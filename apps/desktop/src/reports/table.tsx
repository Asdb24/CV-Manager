import { IconArrowRight } from "@tabler/icons-react";
import type { ReportRow } from "@cv/api-client/report";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Checkbox } from "@cv/ui/components/ui/checkbox";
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
import { reviewHash } from "../applications/review-route";
import { useBlindScoring } from "../applications/review/blind-pane";
import { MANDATORY_STATE_LABELS } from "../applications/review/report-model";
import {
  AI_JOB_STATE_LABELS,
  openReviewLabel,
  RECOMMENDATION_VARIANT,
  recommendationLabel,
} from "../format";
import { hasPendingAiProposal } from "./row-filter";

export const SORT_CAPTION = "Sắp xếp theo tổng điểm đã chấm";
export const UNKNOWN_TOTAL_GROUP = "Đã chấm, còn mục Chưa rõ";
export const UNASSESSED_GROUP = "Chưa chấm";

const points = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * The confirmed total, "Chưa có tổng" when assessed with a weighted Unknown, or
 * "Chưa chấm" before any assessment: a missing total is never shown as 0.
 */
export function totalText(row: ReportRow): string {
  if (!row.assessment) return "Chưa chấm";
  if (row.assessment.total == null) return "Chưa có tổng";
  return points.format(Number(row.assessment.total));
}

function recommendation(row: ReportRow) {
  if (!row.assessment)
    return <span className="text-sm text-muted-foreground">Chưa đánh giá</span>;
  const value = row.assessment.recommendation;
  return (
    <span className="flex flex-col items-start gap-1">
      <Badge variant={RECOMMENDATION_VARIANT[value]} className="report-badge">
        {recommendationLabel(value)}
      </Badge>
      <small className="block text-xs leading-snug text-muted-foreground">
        Bắt buộc: {MANDATORY_STATE_LABELS[row.assessment.mandatory]}
      </small>
    </span>
  );
}

function aiChip(row: ReportRow) {
  const used = row.assessment?.ai_assisted;
  const state = row.ai_job_state;
  if (!state && !used)
    return <span className="text-sm text-muted-foreground">Chưa dùng AI</span>;
  return (
    <span className="flex flex-col items-start gap-1">
      {state && (
        <Badge
          variant={
            state === "failed"
              ? "destructive"
              : state === "completed"
                ? "accent"
                : "secondary"
          }
        >
          {AI_JOB_STATE_LABELS[state]}
        </Badge>
      )}
      {used && (
        <small className="block text-xs leading-snug text-muted-foreground">
          Điểm đã chấm có tham khảo đề xuất AI
        </small>
      )}
    </span>
  );
}

/** Rows ticked for a side-by-side comparison; `block` says why a row cannot join them. */
export type RowSelection = {
  chosen: (row: ReportRow) => boolean;
  block: (row: ReportRow) => string | null;
  toggle: (row: ReportRow, on: boolean) => void;
};

function SelectCell({ row, select }: { row: ReportRow; select: RowSelection }) {
  const blindOn = useBlindScoring();
  const name = candidateName(row, blindOn, "ứng viên");
  const chosen = select.chosen(row);
  const block = chosen ? null : select.block(row);
  return (
    <TableCell className="w-12 px-3 py-2.5 align-top">
      {/* Not disabled: a blocked box stays focusable, so its name with the reason is read,
          and ticking it puts the reason in the comparison bar. */}
      <Checkbox
        checked={chosen}
        aria-disabled={block !== null || undefined}
        className={block !== null ? "opacity-50" : undefined}
        title={block ?? undefined}
        aria-label={
          block
            ? `So sánh hồ sơ của ${name} (không chọn được: ${block})`
            : `So sánh hồ sơ của ${name}`
        }
        onCheckedChange={(checked) => {
          select.toggle(row, checked === true);
        }}
      />
    </TableCell>
  );
}

function Rows({
  rows,
  showPosition,
  select,
}: {
  rows: ReportRow[];
  showPosition: boolean;
  select: RowSelection | undefined;
}) {
  const blindOn = useBlindScoring();
  return rows.map((row) => {
    const hasNumericTotal = row.assessment?.total != null;
    const actionLabel = openReviewLabel(hasPendingAiProposal(row));
    return (
      <TableRow key={row.application_id}>
        {select && <SelectCell row={row} select={select} />}
        <TableCell className="px-3 py-2.5 align-top whitespace-normal [overflow-wrap:break-word]">
          <span className="report-candidate font-semibold text-foreground">
            {candidateName(row, blindOn, "Ứng viên chưa có tên")}
          </span>
        </TableCell>
        {showPosition && (
          <TableCell className="px-3 py-2.5 align-top whitespace-normal [overflow-wrap:break-word]">
            <span className="block font-semibold text-foreground">
              {row.position_title}
            </span>
            <small className="mt-0.5 block text-xs leading-snug text-muted-foreground">
              {row.company_name}
            </small>
          </TableCell>
        )}
        <TableCell className="px-3 py-2.5 align-top">
          <Badge variant="secondary" className="whitespace-nowrap">
            {row.stage_label}
          </Badge>
        </TableCell>
        <TableCell
          className={
            hasNumericTotal
              ? "report-total px-3 py-2.5 align-top font-mono font-bold whitespace-nowrap text-foreground tabular-nums"
              : "report-total px-3 py-2.5 align-top text-sm text-muted-foreground"
          }
        >
          {totalText(row)}
        </TableCell>
        <TableCell className="px-3 py-2.5 align-top">
          {recommendation(row)}
        </TableCell>
        <TableCell className="px-3 py-2.5 align-top whitespace-normal [overflow-wrap:break-word]">
          {aiChip(row)}
        </TableCell>
        <TableCell className="px-3 py-2.5 text-right align-top whitespace-nowrap">
          <Button
            variant="outline"
            size="sm"
            className="whitespace-nowrap"
            asChild
          >
            <a
              href={`#${reviewHash(row.application_id)}`}
              data-report-open={row.application_id}
              aria-label={`${actionLabel}: mở hồ sơ của ${candidateName(row, blindOn, "ứng viên")}`}
            >
              {actionLabel}
              <IconArrowRight className="size-4" aria-hidden="true" />
            </a>
          </Button>
        </TableCell>
      </TableRow>
    );
  });
}

function partitionReportRows(rows: readonly ReportRow[]) {
  const scored = rows.filter((row) => row.score_group === "scored");
  const unknownTotal = rows.filter(
    (row) => row.score_group !== "scored" && row.assessment !== null,
  );
  const unassessed = rows.filter(
    (row) => row.score_group !== "scored" && row.assessment === null,
  );
  return { scored, unknownTotal, unassessed };
}

/** Rows in the exact group order `ReportTable` renders: scored, unknown total, unassessed. */
export function orderedReportRows(rows: readonly ReportRow[]): ReportRow[] {
  const { scored, unknownTotal, unassessed } = partitionReportRows(rows);
  return [...scored, ...unknownTotal, ...unassessed];
}

/**
 * Applications sorted by the staff-confirmed total, as the server ordered them. Rows
 * without a total form their own groups after every scored row; nothing is ranked by AI.
 */
export function ReportTable({
  rows,
  showPosition,
  label,
  select,
  limit,
}: {
  rows: ReportRow[];
  showPosition: boolean;
  label: string;
  select?: RowSelection | undefined;
  limit?: number | undefined;
}) {
  const { scored, unknownTotal, unassessed } = partitionReportRows(rows);
  const cap = limit === undefined ? rows.length : Math.max(0, limit);
  const shownScored = scored.slice(0, cap);
  const shownUnknown = unknownTotal.slice(
    0,
    Math.max(0, cap - shownScored.length),
  );
  const shownUnassessed = unassessed.slice(
    0,
    Math.max(0, cap - shownScored.length - shownUnknown.length),
  );
  const columns = (showPosition ? 7 : 6) + (select ? 1 : 0);
  return (
    <Table
      className="[&_thead_th]:align-bottom"
      aria-label={label}
      containerLabel={`${label}, có thể cuộn ngang`}
    >
      <TableCaption className="text-left text-muted-foreground">
        {SORT_CAPTION}. Hồ sơ chưa có tổng điểm nằm ở nhóm “
        {UNKNOWN_TOTAL_GROUP}” và “{UNASSESSED_GROUP}” ở cuối bảng; đề xuất AI
        không được tính là điểm. “Chưa rõ” không được tính là 0.
      </TableCaption>
      <TableHeader>
        <TableRow>
          {select && (
            <TableHead scope="col" className="px-3 py-2.5 whitespace-normal">
              So sánh
            </TableHead>
          )}
          <TableHead
            scope="col"
            className="min-w-[6.5rem] px-3 py-2.5 whitespace-normal"
          >
            Ứng viên
          </TableHead>
          {showPosition && (
            <TableHead scope="col" className="px-3 py-2.5 whitespace-normal">
              Vị trí
            </TableHead>
          )}
          <TableHead scope="col" className="px-3 py-2.5 whitespace-normal">
            Giai đoạn
          </TableHead>
          <TableHead scope="col" className="px-3 py-2.5 whitespace-normal">
            Tổng điểm đã chấm
          </TableHead>
          <TableHead scope="col" className="px-3 py-2.5 whitespace-normal">
            Khuyến nghị &amp; bắt buộc
          </TableHead>
          <TableHead scope="col" className="px-3 py-2.5 whitespace-normal">
            AI
          </TableHead>
          <TableHead scope="col" className="px-3 py-2.5">
            <span className="sr-only">Thao tác</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <Rows rows={shownScored} showPosition={showPosition} select={select} />
      </TableBody>
      {shownUnknown.length > 0 && (
        <TableBody className="report-insufficient">
          <TableRow className="report-group-row">
            <TableHead
              scope="colgroup"
              colSpan={columns}
              className="border-t border-border bg-muted/85 px-3 py-2.5 text-left text-xs font-bold whitespace-normal text-muted-foreground"
            >
              {UNKNOWN_TOTAL_GROUP} ({String(unknownTotal.length)})
            </TableHead>
          </TableRow>
          <Rows
            rows={shownUnknown}
            showPosition={showPosition}
            select={select}
          />
        </TableBody>
      )}
      {shownUnassessed.length > 0 && (
        <TableBody className="report-unassessed">
          <TableRow className="report-group-row">
            <TableHead
              scope="colgroup"
              colSpan={columns}
              className="border-t border-border bg-muted/85 px-3 py-2.5 text-left text-xs font-bold whitespace-normal text-muted-foreground"
            >
              {UNASSESSED_GROUP} ({String(unassessed.length)})
            </TableHead>
          </TableRow>
          <Rows
            rows={shownUnassessed}
            showPosition={showPosition}
            select={select}
          />
        </TableBody>
      )}
    </Table>
  );
}
