import { useEffect, useRef } from "react";
import { IconPrinter } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import { formatTimestamp, recommendationLabel } from "../../format";
import type { SavedAssessmentPrint } from "../print-sheet";
import { useBlindScoring, useRedact } from "./blind-pane";
import { factText } from "./draft";
import {
  buildReport,
  reportTitle,
  type AssessmentReport,
} from "./report-model";

/**
 * "In hoặc lưu PDF": reads the saved assessment again through the shared print controller,
 * lays it out as a report outside the app (a print-only block under <body>) and opens the
 * system print dialog, where staff print it or choose "Save as PDF". Nothing is written by
 * the app, so no export file is left behind.
 */
export function ReportPrintButton({
  print,
  candidateName,
  positionTitle,
  companyName,
  stageLabel,
}: {
  print: SavedAssessmentPrint;
  /** The name the screen shows: the alias while blind scoring is on. */
  candidateName: string;
  positionTitle: string;
  companyName: string;
  stageLabel: string;
}) {
  const blindOn = useBlindScoring();
  const redact = useRedact();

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

  function open() {
    print.start((context) => {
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
      return {
        title: reportTitle(report),
        blind: current.blindOn,
        content: <ReportSheet report={report} />,
      };
    }, "report");
  }

  const loadingSelf = print.status === "loading" && print.source === "report";
  const failedSelf = print.status === "failed" && print.source === "report";

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={print.status === "loading"}
        aria-busy={loadingSelf}
        onClick={open}
      >
        <IconPrinter className="size-4" aria-hidden="true" />
        In hoặc lưu PDF
      </Button>
      {failedSelf && (
        <span role="alert" className="report-print-failed">
          Chưa tạo được báo cáo. Thử lại.
        </span>
      )}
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
            <th scope="col">Bằng chứng trong CV</th>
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
