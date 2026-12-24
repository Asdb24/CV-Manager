import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconPrinter } from "@tabler/icons-react";
import { AssessmentRepository } from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { formatTimestamp, recommendationLabel } from "../../format";
import { useBlindScoring, useRedact } from "./blind-pane";
import { factText } from "./draft";
import {
  buildReport,
  reportTitle,
  type AssessmentReport,
} from "./report-model";
import "../print.css";

type PrintJob = {
  id: number;
  blind: boolean;
  report: AssessmentReport;
};

/**
 * "In hoặc lưu PDF": reads the saved assessment again, lays it out as a report outside the app
 * (a print-only block under <body>) and opens the system print dialog, where staff print it or
 * choose "Save as PDF". Nothing is written by the app, so no export file is left behind.
 */
export function ReportPrintButton({
  session,
  applicationId,
  candidateName,
  positionTitle,
  companyName,
  stageLabel,
}: {
  session: MemorySessionState;
  applicationId: string;
  /** The name the screen shows: the alias while blind scoring is on. */
  candidateName: string;
  positionTitle: string;
  companyName: string;
  stageLabel: string;
}) {
  const blindOn = useBlindScoring();
  const redact = useRedact();
  const [status, setStatus] = useState<"idle" | "loading" | "failed">("idle");
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const jobIdRef = useRef(0);

  // Keep latest display/blind context in a ref so an in-flight fetch snapshots
  // the current blind state when it settles, without triggering surprise re-prints.
  const latestRef = useRef({
    candidateName,
    positionTitle,
    companyName,
    stageLabel,
    blindOn,
    redact,
  });
  useEffect(() => {
    latestRef.current = {
      candidateName,
      positionTitle,
      companyName,
      stageLabel,
      blindOn,
      redact,
    };
  }, [candidateName, positionTitle, companyName, stageLabel, blindOn, redact]);

  useEffect(() => {
    requestRef.current?.abort();
    requestRef.current = null;
    setStatus("idle");
    setPrintJob(null);
    return () => {
      requestRef.current?.abort();
      requestRef.current = null;
    };
  }, [applicationId, session]);

  // If blind scoring turns on while a non-blind sheet is still mounted, unmount it at once.
  useEffect(() => {
    if (blindOn && printJob && !printJob.blind) {
      setPrintJob(null);
    }
  }, [blindOn, printJob]);

  // Print once the report is in the page; restore document.title on afterprint, unmount, or error.
  useEffect(() => {
    if (!printJob) return;
    const activeJobId = printJob.id;
    const previousTitle = document.title;
    document.title = reportTitle(printJob.report);
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      window.removeEventListener("afterprint", done);
      document.title = previousTitle;
    };
    const done = () => {
      cleanup();
      setPrintJob((current) => (current?.id === activeJobId ? null : current));
    };
    window.addEventListener("afterprint", done, { once: true });
    try {
      window.print();
    } catch {
      cleanup();
      setPrintJob((current) => (current?.id === activeJobId ? null : current));
    }
    return cleanup;
  }, [printJob]);

  function open() {
    if (requestRef.current && !requestRef.current.signal.aborted) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setStatus("loading");
    new AssessmentRepository(session)
      .context(applicationId, controller.signal)
      .then(
        (context) => {
          if (requestRef.current === controller) requestRef.current = null;
          if (controller.signal.aborted) return;
          const current = latestRef.current;
          const report = buildReport(
            {
              candidateName: current.candidateName,
              positionTitle: current.positionTitle,
              companyName: current.companyName,
              stageLabel: current.stageLabel,
              context,
              printedAt: new Date().toISOString(),
            },
            {
              factText,
              recommendation: recommendationLabel,
              time: formatTimestamp,
              redact: current.redact,
            },
          );
          jobIdRef.current += 1;
          setStatus("idle");
          setPrintJob({
            id: jobIdRef.current,
            blind: current.blindOn,
            report,
          });
        },
        () => {
          if (requestRef.current === controller) requestRef.current = null;
          if (!controller.signal.aborted) setStatus("failed");
        },
      );
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={status === "loading"}
        aria-busy={status === "loading"}
        onClick={open}
      >
        <IconPrinter className="size-4" aria-hidden="true" />
        In hoặc lưu PDF
      </Button>
      {status === "failed" && (
        <span role="alert" className="report-print-failed">
          Chưa tạo được báo cáo. Thử lại.
        </span>
      )}
      {printJob &&
        createPortal(<ReportSheet report={printJob.report} />, document.body)}
    </>
  );
}

function ReportSheet({ report }: { report: AssessmentReport }) {
  return (
    <article className="print-report" lang="vi">
      <h1>Báo cáo đánh giá hồ sơ</h1>
      <dl className="print-report-facts">
        <div>
          <dt>Ứng viên</dt>
          <dd>{report.candidate}</dd>
        </div>
        <div>
          <dt>Vị trí</dt>
          <dd>
            {report.position} · {report.company}
          </dd>
        </div>
        <div>
          <dt>Giai đoạn</dt>
          <dd>{report.stage}</dd>
        </div>
        <div>
          <dt>Bộ tiêu chí</dt>
          <dd>{report.rubric}</dd>
        </div>
      </dl>
      {report.assessment ? (
        <dl className="print-report-facts">
          <div>
            <dt>Tổng điểm đã chấm</dt>
            <dd>{report.assessment.total}</dd>
          </div>
          <div>
            <dt>Khuyến nghị</dt>
            <dd>{report.assessment.recommendation}</dd>
          </div>
          <div>
            <dt>Người chấm</dt>
            <dd>
              {report.assessment.assessor} · {report.assessment.savedAt} ·{" "}
              {report.assessment.revision}
            </dd>
          </div>
          {report.assessment.reason && (
            <div>
              <dt>Lý do sửa</dt>
              <dd>{report.assessment.reason}</dd>
            </div>
          )}
        </dl>
      ) : (
        <p>Hồ sơ chưa có đánh giá nào được lưu theo bộ tiêu chí này.</p>
      )}
      <table>
        <thead>
          <tr>
            <th scope="col">Tiêu chí</th>
            <th scope="col">Trọng số</th>
            <th scope="col">Mức</th>
            <th scope="col">Căn cứ trong CV</th>
          </tr>
        </thead>
        <tbody>
          {report.criteria.map((criterion) => (
            <tr key={criterion.key}>
              <th scope="row">
                {criterion.title}
                {criterion.mandatory && (
                  <small>
                    {criterion.mandatory}
                    {criterion.mandatoryState
                      ? `: ${criterion.mandatoryState}`
                      : ""}
                  </small>
                )}
              </th>
              <td>{criterion.weight}</td>
              <td>
                {criterion.level}
                {criterion.source && <small>{criterion.source}</small>}
                {criterion.overrideReason && (
                  <small>Lý do: {criterion.overrideReason}</small>
                )}
              </td>
              <td>
                {criterion.evidence.length > 0 ? (
                  <ul>
                    {criterion.evidence.map((text, index) => (
                      <li key={index}>{text}</li>
                    ))}
                  </ul>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {report.notes.map((note) => (
        <p key={note} className="print-report-note">
          {note}
        </p>
      ))}
      <p className="print-report-note">In lúc {report.printedAt}.</p>
    </article>
  );
}
