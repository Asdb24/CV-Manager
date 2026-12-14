import type { ReportRow } from "@cv/api-client/report";
import { Badge } from "@cv/ui/reference/components/ui/badge";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Checkbox } from "@cv/ui/reference/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/reference/components/ui/table";
import { candidateName } from "../applications/blind";
import { useBlindScoring } from "../applications/review/blind-pane";
import { recommendationLabel } from "../format";
import "./style.css";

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
    return <span className="report-muted">Chưa đánh giá</span>;
  const value = row.assessment.recommendation;
  return (
    <Badge
      variant={
        value === "tot"
          ? "default"
          : value === "loai"
            ? "destructive"
            : "outline"
      }
      className="report-badge"
    >
      {recommendationLabel(value)}
    </Badge>
  );
}

function aiChip(row: ReportRow) {
  const used = row.assessment?.ai_assisted;
  const state = row.ai_job_state;
  if (!state && !used)
    return <span className="report-muted">Chưa dùng AI</span>;
  return (
    <span className="report-ai">
      {state && (
        <Badge
          variant={state === "failed" ? "destructive" : "secondary"}
          className="report-badge"
        >
          {AI_STATE[state] ?? state}
        </Badge>
      )}
      {used && <small>Điểm đã chấm có tham khảo đề xuất AI</small>}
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
    <TableCell className="report-select">
      {/* Not disabled: a blocked box stays focusable, so its name with the reason is read,
          and ticking it puts the reason in the comparison bar. */}
      <Checkbox
        checked={chosen}
        aria-disabled={block !== null || undefined}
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
  return rows.map((row) => (
    <TableRow key={row.application_id}>
      {select && <SelectCell row={row} select={select} />}
      <TableCell>
        <span className="report-candidate">
          {candidateName(row, blindOn, "Chưa xác định")}
        </span>
      </TableCell>
      {showPosition && (
        <TableCell>
          <span className="report-position">{row.position_title}</span>
          <small>{row.company_name}</small>
        </TableCell>
      )}
      <TableCell>{row.stage_label}</TableCell>
      <TableCell className="report-total">{totalText(row)}</TableCell>
      <TableCell>{recommendation(row)}</TableCell>
      <TableCell>
        {row.assessment ? (MANDATORY[row.assessment.mandatory] ?? "") : ""}
      </TableCell>
      <TableCell>{aiChip(row)}</TableCell>
      <TableCell>
        <Button variant="link" className="report-open" asChild>
          <a
            href={`#review/${encodeURIComponent(row.application_id)}`}
            aria-label={`Mở màn hình đánh giá hồ sơ của ${candidateName(row, blindOn, "ứng viên")}`}
          >
            Mở đánh giá
          </a>
        </Button>
      </TableCell>
    </TableRow>
  ));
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
  const columns = (showPosition ? 8 : 7) + (select ? 1 : 0);
  return (
    <Table className="report-table" aria-label={label}>
      <TableCaption>
        {SORT_CAPTION}. Hồ sơ chưa có tổng điểm nằm trong nhóm “
        {INSUFFICIENT_GROUP}” ở cuối bảng; đề xuất AI không được tính là điểm.
      </TableCaption>
      <TableHeader>
        <TableRow>
          {select && <TableHead scope="col">So sánh</TableHead>}
          <TableHead scope="col">Ứng viên</TableHead>
          {showPosition && <TableHead scope="col">Vị trí</TableHead>}
          <TableHead scope="col">Giai đoạn</TableHead>
          <TableHead scope="col">Tổng điểm đã chấm</TableHead>
          <TableHead scope="col">Khuyến nghị</TableHead>
          <TableHead scope="col">Tiêu chí bắt buộc</TableHead>
          <TableHead scope="col">AI</TableHead>
          <TableHead scope="col">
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
            <TableHead scope="colgroup" colSpan={columns}>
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
