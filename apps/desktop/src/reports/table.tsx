import type { ReportRow } from "@cv/api-client/report";
import { Badge } from "@cv/ui/reference/components/ui/badge";
import { Button } from "@cv/ui/reference/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/reference/components/ui/table";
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

function Rows({
  rows,
  showPosition,
}: {
  rows: ReportRow[];
  showPosition: boolean;
}) {
  return rows.map((row) => (
    <TableRow key={row.application_id}>
      <TableCell>
        <span className="report-candidate">
          {row.candidate_name ?? "Chưa xác định"}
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
            aria-label={`Mở màn hình đánh giá hồ sơ của ${row.candidate_name ?? "ứng viên"}`}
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
}: {
  rows: ReportRow[];
  showPosition: boolean;
  label: string;
}) {
  const scored = rows.filter((row) => row.score_group === "scored");
  const insufficient = rows.filter((row) => row.score_group !== "scored");
  const columns = showPosition ? 8 : 7;
  return (
    <Table className="report-table" aria-label={label}>
      <TableCaption>
        {SORT_CAPTION}. Hồ sơ chưa có tổng điểm nằm trong nhóm “
        {INSUFFICIENT_GROUP}” ở cuối bảng; đề xuất AI không được tính là điểm.
      </TableCaption>
      <TableHeader>
        <TableRow>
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
        <Rows rows={scored} showPosition={showPosition} />
      </TableBody>
      {insufficient.length > 0 && (
        <TableBody className="report-insufficient">
          <TableRow className="report-group-row">
            <TableHead scope="colgroup" colSpan={columns}>
              {INSUFFICIENT_GROUP} ({insufficient.length})
            </TableHead>
          </TableRow>
          <Rows rows={insufficient} showPosition={showPosition} />
        </TableBody>
      )}
    </Table>
  );
}
