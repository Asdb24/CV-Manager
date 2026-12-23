import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconPrinter } from "@tabler/icons-react";
import {
  AssessmentRepository,
  type AssessmentContext,
} from "@cv/api-client/assessment";
import type { MemorySessionState } from "@cv/api-client/session";
import { Button } from "@cv/ui/components/ui/button";
import { formatTimestamp, recommendationLabel } from "../../format";
import { useRedact } from "./blind-pane";
import { factText } from "./draft";
import {
  buildReport,
  reportTitle,
  type AssessmentReport,
} from "./report-model";
import "../print.css";

type State =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; context: AssessmentContext; printedAt: string }
  | { kind: "failed" };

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
  const [state, setState] = useState<State>({ kind: "idle" });
  const redact = useRedact();
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );
  // Built from what the screen shows now: blind scoring may be turned on while the
  // assessment is read.
  const report = useMemo(
    () =>
      state.kind === "ready"
        ? buildReport(
            {
              candidateName,
              positionTitle,
              companyName,
              stageLabel,
              context: state.context,
              printedAt: state.printedAt,
            },
            {
              factText,
              recommendation: recommendationLabel,
              time: formatTimestamp,
              redact,
            },
          )
        : null,
    [state, candidateName, positionTitle, companyName, stageLabel, redact],
  );
  // Print once the report is in the page; the browser restores the title afterwards.
  useEffect(() => {
    if (!report) return;
    const title = document.title;
    document.title = reportTitle(report);
    const done = () => {
      document.title = title;
      setState({ kind: "idle" });
    };
    window.addEventListener("afterprint", done, { once: true });
    window.print();
    return () => {
      window.removeEventListener("afterprint", done);
      document.title = title;
    };
  }, [report]);

  function open() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState({ kind: "loading" });
    new AssessmentRepository(session)
      .context(applicationId, controller.signal)
      .then(
        (context) => {
          if (controller.signal.aborted) return;
          setState({
            kind: "ready",
            context,
            printedAt: new Date().toISOString(),
          });
        },
        () => {
          if (!controller.signal.aborted) setState({ kind: "failed" });
        },
      );
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={state.kind === "loading"}
        onClick={open}
      >
        <IconPrinter className="size-4" aria-hidden="true" />
        In hoặc lưu PDF
      </Button>
      {state.kind === "failed" && (
        <span role="alert" className="report-print-failed">
          Chưa tạo được báo cáo. Thử lại.
        </span>
      )}
      {report && createPortal(<ReportSheet report={report} />, document.body)}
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
