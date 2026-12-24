import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconPrinter } from "@tabler/icons-react";
import type { ReportRow } from "@cv/api-client/report";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Label } from "@cv/ui/components/ui/label";
import { stageLabels } from "../applications/commands";
import { factText } from "../applications/review/draft";
import { formatTimestamp, recommendationLabel } from "../format";
import {
  buildShortlistDossier,
  shortlistDocumentTitle,
  type ShortlistCandidateInput,
  type ShortlistDossier,
} from "./shortlist-model";
import type { Column } from "./table";
import "../applications/print.css";

type PrintJob = { id: number; dossier: ShortlistDossier };

function shortlistCandidatesOf(
  columns: readonly Column[],
  rows: readonly ReportRow[],
): ShortlistCandidateInput[] {
  return columns.map((column, index) => {
    const row = rows.find(
      (item) => item.application_id === column.context.application_id,
    );
    return {
      context: column.context,
      realName: column.realName,
      fallbackName: `Hồ sơ ${String(index + 1)}`,
      stageLabel: row ? stageLabels[row.stage] : "—",
    };
  });
}

/**
 * 1-click Shortlist print/PDF control on the comparison screen.
 * Captures an immutable print snapshot on click so toggling options never triggers surprise prints,
 * and clears any lingering unredacted print sheet immediately if global blind scoring turns on.
 */
export function ShortlistPrintControls({
  positionTitle,
  companyName,
  columns,
  rows,
  blindOn,
}: {
  positionTitle: string;
  companyName: string | null;
  columns: readonly Column[];
  rows: readonly ReportRow[];
  blindOn: boolean;
}) {
  const toggleId = useId();
  const [hideNames, setHideNames] = useState(false);
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  const nextJobId = useRef(0);
  const anonymous = blindOn || hideNames;
  const columnsKey = columns
    .map((column) => column.context.application_id)
    .join(",");

  // Clear any open print portal if the compared shortlist changes.
  useEffect(() => {
    setPrintJob(null);
  }, [positionTitle, companyName, columnsKey]);

  // Never keep a non-anonymous print portal mounted if anonymity turns on.
  useEffect(() => {
    if (anonymous && printJob && !printJob.dossier.anonymous) {
      setPrintJob(null);
    }
  }, [anonymous, printJob]);

  useEffect(() => {
    if (!printJob) return;
    const activeJobId = printJob.id;
    const previousTitle = document.title;
    document.title = shortlistDocumentTitle(printJob.dossier);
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

  function startPrint() {
    if (columns.length === 0) return;
    const dossier = buildShortlistDossier(
      {
        positionTitle,
        companyName,
        anonymous,
        printedAt: new Date().toISOString(),
        candidates: shortlistCandidatesOf(columns, rows),
      },
      {
        factText,
        recommendation: recommendationLabel,
        time: formatTimestamp,
      },
    );
    nextJobId.current += 1;
    setPrintJob({ id: nextJobId.current, dossier });
  }

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <div className="flex items-center gap-1.5">
        <Checkbox
          id={toggleId}
          checked={anonymous}
          disabled={blindOn}
          onCheckedChange={(checked) => {
            setHideNames(checked === true);
          }}
        />
        <Label
          htmlFor={toggleId}
          className={
            blindOn
              ? "cursor-not-allowed text-xs font-medium text-muted-foreground opacity-70"
              : "cursor-pointer text-xs font-medium text-muted-foreground"
          }
        >
          {blindOn ? "Ẩn tên ứng viên (đang chấm ẩn danh)" : "Ẩn tên ứng viên"}
        </Label>
      </div>
      <Button
        type="button"
        variant="default"
        size="sm"
        disabled={columns.length === 0}
        onClick={startPrint}
      >
        <IconPrinter className="size-4" aria-hidden="true" />
        Xuất Shortlist (In / PDF)
      </Button>
      {printJob &&
        createPortal(
          <ShortlistSheet dossier={printJob.dossier} />,
          document.body,
        )}
    </div>
  );
}

function ShortlistSheet({ dossier }: { dossier: ShortlistDossier }) {
  return (
    <article className="print-report" lang="vi">
      <h1>
        Gói đề xuất ứng viên (Shortlist)
        {dossier.anonymous ? " — Chế độ ẩn danh" : ""}
      </h1>
      <dl className="print-report-facts">
        <div>
          <dt>Vị trí tuyển dụng</dt>
          <dd>
            {dossier.positionTitle}
            {dossier.companyName ? ` · ${dossier.companyName}` : ""}
          </dd>
        </div>
        <div>
          <dt>Bộ tiêu chí</dt>
          <dd>{dossier.rubricLabel}</dd>
        </div>
      </dl>

      <table>
        <thead>
          <tr>
            <th scope="col">Ứng viên</th>
            <th scope="col">Giai đoạn</th>
            <th scope="col">Tổng điểm đã xác nhận</th>
            <th scope="col">Khuyến nghị</th>
          </tr>
        </thead>
        <tbody>
          {dossier.candidates.map((candidate) => (
            <tr key={candidate.applicationId}>
              <th scope="row">{candidate.displayName}</th>
              <td>{candidate.stageLabel}</td>
              <td>{candidate.total}</td>
              <td>{candidate.recommendation}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {dossier.criteria.length > 0 && (
        <table>
          <thead>
            <tr>
              <th scope="col">Tiêu chí</th>
              {dossier.candidates.map((candidate) => (
                <th key={candidate.applicationId} scope="col">
                  {candidate.displayName}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {dossier.criteria.map((row) => (
              <tr key={row.key}>
                <th scope="row">
                  {row.title} ({row.weight})
                  {row.widest && (
                    <small>Chênh lệch lớn nhất giữa ứng viên</small>
                  )}
                  {row.mandatory && <small>{row.mandatory}</small>}
                </th>
                {row.cells.map((cell) => (
                  <td key={cell.applicationId}>
                    <strong>{cell.level}</strong>
                    {cell.mandatoryState && (
                      <small>Bắt buộc: {cell.mandatoryState}</small>
                    )}
                    {cell.evidence.length > 0 && (
                      <ul>
                        {cell.evidence.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    )}
                    {cell.omittedEvidenceCount > 0 && (
                      <small>
                        +{cell.omittedEvidenceCount} căn cứ khác trong hồ sơ
                      </small>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {dossier.followUpQuestions.length > 0 && (
        <section className="print-report-flow">
          <h2>Điểm cần làm rõ khi phỏng vấn</h2>
          <ul>
            {dossier.followUpQuestions.map((item) => (
              <li key={item.applicationId}>
                <strong>{item.candidateName}:</strong>{" "}
                {item.unknownCriteria.join("; ")}
              </li>
            ))}
          </ul>
        </section>
      )}

      {dossier.notes.map((note) => (
        <p key={note} className="print-report-note">
          {note}
        </p>
      ))}
      <p className="print-report-note">Xuất lúc {dossier.printedAt}.</p>
    </article>
  );
}
