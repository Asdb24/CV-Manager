import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/components/ui/table";
import { candidateName } from "../applications/blind";
import { stageLabels } from "../applications/commands";
import { IntegrityBadge } from "../applications/integrity-badge";
import { useBlindScoring } from "../applications/review/blind-pane";
import { formatTimestamp, recommendationLabel } from "../format";
import type { BoardRow } from "./client";
import {
  bandTitle,
  coverageText,
  mandatoryNotes,
  PARTIAL_LABEL,
  partialLines,
  partialRuleText,
  type PartialRule,
} from "./estimate";
import {
  awaitsReading,
  estimateBand,
  needsRunAi,
  progressText,
  rankChangeText,
  rankDetailText,
  type EstimateBand,
  type RankChange,
} from "./matching";

const points = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const ESTIMATE_LABEL = "AI ước tính · chưa xác nhận";

export function OpenReview({ row }: { row: BoardRow }) {
  const name = candidateName(row, useBlindScoring(), "ứng viên");
  return (
    <Button variant="link" size="sm" className="px-2 whitespace-nowrap" asChild>
      <a
        href={`#review/${encodeURIComponent(row.application_id)}`}
        aria-label={`Mở chấm điểm hồ sơ của ${name}`}
      >
        Mở chấm điểm
      </a>
    </Button>
  );
}

export function ConfirmedTable({ rows }: { rows: BoardRow[] }) {
  const blindOn = useBlindScoring();
  return (
    <Table aria-label="Hồ sơ đã xác nhận">
      <TableCaption>
        Sắp xếp theo tổng điểm nhân viên đã chấm. Hồ sơ chưa đủ dữ liệu để tính
        tổng nằm cuối bảng.
      </TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col" className="px-3 py-2.5 min-w-[12rem]">
            Ứng viên
          </TableHead>
          <TableHead scope="col" className="px-3 py-2.5">
            Tổng điểm đã chấm
          </TableHead>
          <TableHead scope="col" className="px-3 py-2.5">
            Khuyến nghị
          </TableHead>
          <TableHead scope="col" className="px-3 py-2.5">
            Giai đoạn
          </TableHead>
          <TableHead
            scope="col"
            className="w-px px-3 py-2.5 text-right whitespace-nowrap"
          >
            <span className="sr-only">Thao tác</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const confirmed = row.confirmed;
          return (
            <TableRow key={row.application_id}>
              <TableCell className="px-3 py-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    data-screening-candidate=""
                    className="font-semibold text-foreground"
                  >
                    {candidateName(row, blindOn, "Chưa xác định")}
                  </span>
                  <IntegrityBadge summary={row.integrity} />
                </div>
                {confirmed && (
                  <small className="mt-0.5 block text-xs text-muted-foreground">
                    Chấm lúc {formatTimestamp(confirmed.assessed_at)}
                    {confirmed.ai_assisted ? ", có tham khảo đề xuất AI" : ""}
                  </small>
                )}
              </TableCell>
              <TableCell data-screening-total="" className="px-3 py-2">
                {confirmed?.total == null ? (
                  <span className="text-sm text-muted-foreground">
                    Chưa xác định
                  </span>
                ) : (
                  <span className="font-mono text-sm font-semibold text-foreground tabular-nums">
                    {points.format(Number(confirmed.total))}
                  </span>
                )}
              </TableCell>
              <TableCell className="px-3 py-2">
                {confirmed && (
                  <Badge
                    variant={
                      confirmed.recommendation === "tot"
                        ? "success"
                        : confirmed.recommendation === "loai"
                          ? "destructive"
                          : "outline"
                    }
                  >
                    {recommendationLabel(confirmed.recommendation)}
                  </Badge>
                )}
              </TableCell>
              <TableCell className="px-3 py-2 text-sm text-foreground">
                {stageLabels[row.stage]}
              </TableCell>
              <TableCell className="w-px px-3 py-2 text-right whitespace-nowrap">
                <OpenReview row={row} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/** The AI estimate cell: the full estimate, the one on the known criteria (told
 * apart by its words, not only its look), why there is none, or "Chưa có". */
export function EstimateCell({ row }: { row: BoardRow }) {
  const coverage = row.ai_coverage;
  const notes = coverage ? mandatoryNotes(coverage) : [];
  const noteLines = notes.map((note) => (
    <small key={note} className="mt-0.5 block text-xs font-medium text-warning">
      {note}
    </small>
  ));

  if (row.ai_estimate) {
    return (
      <div className="grid gap-1">
        <span className="inline-flex flex-wrap items-center gap-2">
          <Badge variant="estimate">{ESTIMATE_LABEL}</Badge>
          <span className="font-mono text-sm font-semibold text-foreground tabular-nums">
            {points.format(Number(row.ai_estimate.total))}
          </span>
        </span>
        {noteLines}
      </div>
    );
  }

  if (row.ai_partial_estimate) {
    return (
      <div className="grid gap-1">
        <span className="inline-flex flex-wrap items-center gap-2">
          <Badge
            variant="estimate"
            className="border-warning/60 bg-warning-soft/50 text-foreground forced-colors:border-[CanvasText]"
          >
            {PARTIAL_LABEL}
          </Badge>
          <span className="font-mono text-sm font-semibold text-muted-foreground tabular-nums">
            {points.format(Number(row.ai_partial_estimate.value))}
          </span>
        </span>
        {(coverage ? partialLines(coverage) : []).map((line) => (
          <small
            key={line.visible}
            className="block text-xs text-muted-foreground"
          >
            <span aria-hidden="true">{line.visible}</span>
            <span className="sr-only">{line.spoken}</span>
          </small>
        ))}
        {noteLines}
      </div>
    );
  }

  if (coverage) {
    return (
      <span className="text-xs text-muted-foreground">
        {coverageText(coverage)}
      </span>
    );
  }

  return <span className="text-xs text-muted-foreground">Chưa có</span>;
}

/** Pending rows split into their groups, in the order they come. */
export function bands(rows: readonly BoardRow[]): [EstimateBand, BoardRow[]][] {
  const groups: [EstimateBand, BoardRow[]][] = [];
  for (const row of rows) {
    const band = estimateBand(row);
    const last = groups.at(-1);
    if (last?.[0] === band) last[1].push(row);
    else groups.push([band, [row]]);
  }
  return groups;
}

/** Notes on a row pinned to another rubric than the run's; the table says once what
 * that means. */
function RubricNotes({ row }: { row: BoardRow }) {
  if (row.rubric_matches_run) return null;
  const elsewhere = row.confirmed_elsewhere;
  return (
    <>
      <small className="block text-xs text-muted-foreground">
        {row.rubric_version === null
          ? "Chưa gắn bộ tiêu chí"
          : `Chấm theo bộ tiêu chí phiên bản ${String(row.rubric_version)}`}
      </small>
      {elsewhere && (
        <small className="block text-xs text-muted-foreground">
          Đã xác nhận theo phiên bản {elsewhere.rubric_version} lúc{" "}
          {formatTimestamp(elsewhere.assessed_at)}
        </small>
      )}
    </>
  );
}

export function PendingTable({
  rows,
  runVersion,
  partialRule,
  working,
  onRerun,
  onRead,
  canWrite,
  autoQueue,
  intakeActive,
  failures,
  changes,
  sourceTitle,
  now,
}: {
  rows: BoardRow[];
  runVersion: number;
  partialRule: PartialRule;
  /** The application whose CV or AI run is being asked for. */
  working: string | null;
  onRerun: (row: BoardRow) => void;
  onRead: (row: BoardRow) => void;
  canWrite: boolean;
  /** The rescore queue reads the CVs and asks the AI, except for the rows it set aside. */
  autoQueue: boolean;
  /** CVs being added to this run are read and sent to the AI one after another. */
  intakeActive: boolean;
  failures: ReadonlyMap<string, string>;
  changes: Map<string, RankChange> | null;
  /** When the board was last read: a running step's elapsed time counts to it. */
  now: number;
  sourceTitle: string | null;
}) {
  const blindOn = useBlindScoring();
  return (
    <Table aria-label="Hồ sơ chờ xác nhận">
      <TableCaption>
        Thứ tự theo ước tính của AI, chưa phải điểm. Ước tính chưa đủ chỉ tính
        các tiêu chí AI đã rõ; “Chưa rõ” không được tính là 0.{" "}
        {partialRuleText(partialRule)}; hồ sơ còn lại xếp sau theo phần đã rõ,
        và thiếu thông tin không có nghĩa là hồ sơ yếu. Nhân viên mở từng hồ sơ
        để chấm và xác nhận.
        {rows.some((row) => !row.rubric_matches_run) &&
          ` Hồ sơ gắn bộ tiêu chí phiên bản khác vẫn được chấm theo phiên bản đó: ước tính theo phiên bản ${String(runVersion)} ở đây chỉ để so thứ tự; muốn có đề xuất AI để chấm, mở chấm điểm rồi chạy AI ở đó.`}
        {changes &&
          ` Cột thứ tự so với lượt “${sourceTitle ?? "trước"}” chỉ xét các hồ sơ có ước tính AI (đủ hoặc chưa đủ tiêu chí) ở cả hai lượt.`}
      </TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col" className="px-3 py-2.5 min-w-[12rem]">
            Ứng viên
          </TableHead>
          <TableHead scope="col" className="px-3 py-2.5 min-w-[12rem]">
            Tình trạng
          </TableHead>
          <TableHead scope="col" className="min-w-[11rem] px-3 py-2.5">
            Ước tính AI
          </TableHead>
          {changes && (
            <TableHead scope="col" className="px-3 py-2.5">
              So với lượt trước
            </TableHead>
          )}
          <TableHead
            scope="col"
            className="w-px px-3 py-2.5 text-right whitespace-nowrap"
          >
            <span className="sr-only">Thao tác</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      {bands(rows).map(([band, group]) => (
        <TableBody key={band}>
          <TableRow
            data-screening-group=""
            className="bg-muted/60 hover:bg-muted/60"
          >
            <TableHead
              scope="rowgroup"
              colSpan={changes ? 5 : 4}
              className="px-3 py-2 text-xs font-semibold text-foreground"
            >
              {bandTitle(band, group.length)}
            </TableHead>
          </TableRow>
          {group.map((row) => {
            const failure = failures.get(row.application_id);
            // Nothing else will take this row on: its next step is the staff's.
            const byHand =
              canWrite &&
              (failure !== undefined || (!autoQueue && !intakeActive));
            const unread =
              awaitsReading(row) || row.document.extraction === "failed";
            const failed =
              canWrite && !unread && row.ai_job?.state === "failed";
            const ask = byHand && needsRunAi(row);
            // The queue reads a CV once; after a failed reading it waits for staff too.
            const read =
              unread &&
              (byHand ||
                (canWrite &&
                  !intakeActive &&
                  row.document.extraction === "failed"));
            const name = candidateName(row, blindOn, "ứng viên");
            const change = changes?.get(row.application_id);
            return (
              <TableRow key={row.application_id}>
                <TableCell className="px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      data-screening-candidate=""
                      className="font-semibold text-foreground"
                    >
                      {candidateName(row, blindOn, "Chưa xác định")}
                    </span>
                    <IntegrityBadge summary={row.integrity} />
                  </div>
                  <small className="mt-0.5 block text-xs text-muted-foreground">
                    {stageLabels[row.stage]}
                  </small>
                  <RubricNotes row={row} />
                </TableCell>
                <TableCell className="px-3 py-2 text-sm text-foreground">
                  <span>{progressText(row, now)}</span>
                  {failure && (
                    <small className="mt-0.5 block text-xs font-medium text-destructive">
                      Chưa gửi được cho AI: {failure}
                    </small>
                  )}
                </TableCell>
                <TableCell className="px-3 py-2">
                  <EstimateCell row={row} />
                </TableCell>
                {changes && (
                  <TableCell className="px-3 py-2 text-sm whitespace-nowrap text-foreground">
                    <span className="font-medium">
                      {rankChangeText(change)}
                    </span>
                    {change && (
                      <small className="mt-0.5 block text-xs text-muted-foreground">
                        {rankDetailText(change)}
                      </small>
                    )}
                  </TableCell>
                )}
                <TableCell className="w-px px-3 py-2 text-right whitespace-nowrap">
                  <span className="inline-flex min-w-max flex-col items-end justify-end gap-1.5 xl:flex-row xl:items-center">
                    {(failed || ask) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={working !== null}
                        aria-label={
                          failed
                            ? `Chạy lại AI cho hồ sơ của ${name}`
                            : `Chạy AI theo bộ tiêu chí này cho hồ sơ của ${name}`
                        }
                        onClick={() => {
                          onRerun(row);
                        }}
                      >
                        {working === row.application_id
                          ? "Đang gửi…"
                          : failed
                            ? "Chạy lại AI"
                            : "Chạy AI theo bộ tiêu chí này"}
                      </Button>
                    )}
                    {read && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={working !== null}
                        aria-label={`Đọc lại CV của ${name}`}
                        onClick={() => {
                          onRead(row);
                        }}
                      >
                        {working === row.application_id
                          ? "Đang đọc…"
                          : "Đọc lại CV"}
                      </Button>
                    )}
                    <OpenReview row={row} />
                  </span>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      ))}
    </Table>
  );
}
