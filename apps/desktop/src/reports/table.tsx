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
import { useBlindScoring } from "../applications/review/blind-pane";
import { recommendationLabel } from "../format";

export const SORT_CAPTION = "Sắp xếp theo tổng điểm đã chấm";
export const INSUFFICIENT_GROUP = "Chưa đủ dữ liệu";

const MANDATORY: Record<string, string> = {
  pass: "Đạt",
  fail: "Chưa đạt",
  unknown: "Chưa rõ",
  not_required: "Không yêu cầu",
};

const AI_STATE: Record<string, string> = {
  queued: "AI đang chờ",
  running: "AI đang chạy",
  completed: "Có đề xuất AI",
  failed: "AI lỗi",
};

const points = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** The confirmed total, or "Chưa xác định": a missing total is never shown as 0. */
export function totalText(row: ReportRow): string {
  const total = row.assessment?.total;
  return total == null ? "Chưa xác định" : points.format(Number(total));
}

function recommendation(row: ReportRow) {
  if (!row.assessment)
    return <span className="text-sm text-muted-foreground">Chưa đánh giá</span>;
  const value = row.assessment.recommendation;
  const mandatory = MANDATORY[row.assessment.mandatory] ?? "";
  return (
    <span className="flex flex-col items-start gap-1">
      <Badge
        variant={
          value === "tot"
            ? "success"
            : value === "loai"
              ? "destructive"
              : value === "pending"
                ? "warning"
                : "accent"
        }
        className="report-badge"
      >
        {recommendationLabel(value)}
      </Badge>
      {mandatory && (
        <small className="block text-xs leading-snug text-muted-foreground">
          Bắt buộc: {mandatory}
        </small>
      )}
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
          {AI_STATE[state] ?? state}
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
    return (
      <TableRow key={row.application_id}>
        {select && <SelectCell row={row} select={select} />}
        <TableCell className="px-3 py-2.5 align-top whitespace-normal [overflow-wrap:break-word]">
          <span className="report-candidate font-semibold text-foreground">
            {candidateName(row, blindOn, "Chưa xác định")}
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
              href={`#review/${encodeURIComponent(row.application_id)}`}
              aria-label={`Mở đánh giá — Mở màn hình đánh giá hồ sơ của ${candidateName(row, blindOn, "ứng viên")}`}
            >
              Mở đánh giá
              <IconArrowRight className="size-4" aria-hidden="true" />
            </a>
          </Button>
        </TableCell>
      </TableRow>
    );
  });
}

/**
 * Applications sorted by the staff-confirmed total, as the server ordered them. Rows
 * without a total form their own group after every scored row; nothing is ranked by AI.
 */
export function ReportTable({
  rows,
  showPosition,
  label,
  select,
}: {
  rows: ReportRow[];
  showPosition: boolean;
  label: string;
  select?: RowSelection | undefined;
}) {
  const scored = rows.filter((row) => row.score_group === "scored");
  const insufficient = rows.filter((row) => row.score_group !== "scored");
  const columns = (showPosition ? 7 : 6) + (select ? 1 : 0);
  return (
    <Table
      className="[&_thead_th]:align-bottom"
      aria-label={label}
      containerLabel={`${label}, có thể cuộn ngang`}
    >
      <TableCaption className="text-left text-muted-foreground">
        {SORT_CAPTION}. Hồ sơ chưa có tổng điểm nằm trong nhóm “
        {INSUFFICIENT_GROUP}” ở cuối bảng; đề xuất AI không được tính là điểm.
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
        <Rows rows={scored} showPosition={showPosition} select={select} />
      </TableBody>
      {insufficient.length > 0 && (
        <TableBody className="report-insufficient">
          <TableRow className="report-group-row">
            <TableHead
              scope="colgroup"
              colSpan={columns}
              className="border-t border-border bg-muted/85 px-3 py-2.5 text-left text-xs font-bold whitespace-normal text-muted-foreground"
            >
              {INSUFFICIENT_GROUP} ({insufficient.length})
            </TableHead>
          </TableRow>
          <Rows
            rows={insufficient}
            showPosition={showPosition}
            select={select}
          />
        </TableBody>
      )}
    </Table>
  );
}
