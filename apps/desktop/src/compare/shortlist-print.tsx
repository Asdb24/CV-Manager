import { useId, useState } from "react";
import { IconPrinter } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
import { Label } from "@cv/ui/components/ui/label";
import { usePrintSheet } from "../applications/print-sheet";
import { factText } from "../applications/review/draft";
import { formatTimestamp, recommendationLabel } from "../format";
import {
  SHORTLIST_ANONYMOUS_NOTE,
  buildShortlistDossier,
  shortlistDocumentTitle,
  type ShortlistCandidateInput,
  type ShortlistDossier,
} from "./shortlist-model";
import type { Column } from "./table";

function shortlistCandidatesOf(
  columns: readonly Column[],
): ShortlistCandidateInput[] {
  return columns.map((column, index) => ({
    context: column.context,
    realName: column.realName,
    fallbackName: `Hồ sơ ${String(index + 1)}`,
  }));
}

/**
 * 1-click printable proposal list on the comparison screen.
 * Captures an immutable print snapshot on click so toggling options never triggers surprise prints,
 * and clears any lingering unredacted print sheet immediately if anonymity turns on.
 */
export function ShortlistPrintControls({
  positionTitle,
  companyName,
  columns,
  blindOn,
}: {
  positionTitle: string;
  companyName: string | null;
  columns: readonly Column[];
  blindOn: boolean;
}) {
  const toggleId = useId();
  const [hideNames, setHideNames] = useState(false);
  const anonymous = blindOn || hideNames;
  const sheet = usePrintSheet(anonymous);

  function startPrint() {
    if (columns.length === 0) return;
    const dossier = buildShortlistDossier(
      {
        positionTitle,
        companyName,
        anonymous,
        printedAt: new Date().toISOString(),
        candidates: shortlistCandidatesOf(columns),
      },
      {
        factText,
        recommendation: recommendationLabel,
        time: formatTimestamp,
      },
    );
    sheet.print({
      title: shortlistDocumentTitle(dossier),
      blind: dossier.anonymous,
      content: <ShortlistSheet dossier={dossier} />,
    });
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
          {blindOn
            ? "Ẩn tên ứng viên (đang ẩn tên khi chấm)"
            : "Ẩn tên ứng viên"}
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
        In danh sách đề xuất
      </Button>
      {anonymous && (
        <p className="m-0 basis-full text-xs text-muted-foreground">
          {SHORTLIST_ANONYMOUS_NOTE}
        </p>
      )}
      {sheet.portal}
    </div>
  );
}

function ShortlistSheet({ dossier }: { dossier: ShortlistDossier }) {
  return (
    <article className="print-report" lang="vi">
      <h1>
        Danh sách ứng viên đề xuất
        {dossier.anonymous ? " — Ẩn danh" : ""}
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
            <th scope="col">Tổng điểm đã xác nhận</th>
            <th scope="col">Khuyến nghị</th>
          </tr>
        </thead>
        <tbody>
          {dossier.candidates.map((candidate) => (
            <tr key={candidate.applicationId}>
              <th scope="row">{candidate.displayName}</th>
              <td>{candidate.total}</td>
              <td>{candidate.recommendation}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {dossier.criteria.length > 0 && (
        <table className="print-report-compare">
          <thead>
            <tr>
              <th scope="col" className="print-criterion-col">
                Tiêu chí
              </th>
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
                        +{cell.omittedEvidenceCount} bằng chứng khác trong hồ sơ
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
