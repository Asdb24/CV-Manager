import { useId, useState } from "react";
import {
  IconChartDonut3,
  IconCheck,
  IconClock,
  IconCpu,
  IconRefresh,
  IconTable,
  IconUserCheck,
  IconUsers,
} from "@tabler/icons-react";
import type { ReportRow, ReportSummary } from "@cv/api-client/report";
import type { StaffRoute } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
import {
  DonutChart,
  type DonutSegment,
} from "@cv/ui/components/ui/donut-chart";
import { InfoHint } from "@cv/ui/components/ui/info-hint";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@cv/ui/components/ui/table";
import { cn } from "@cv/ui/lib/utils";
import { recommendationLabel } from "../format";

type StageKey = ReportRow["stage"];

const STAGE_ORDER: readonly {
  key: StageKey;
  label: string;
  colorVar: string;
}[] = [
  { key: "received", label: "Đã nhận", colorVar: "var(--chart-1)" },
  { key: "evaluating", label: "Đang đánh giá", colorVar: "var(--chart-2)" },
  { key: "interview", label: "Phỏng vấn", colorVar: "var(--chart-3)" },
  { key: "hired", label: "Đã tuyển", colorVar: "var(--chart-4)" },
  {
    key: "not_continuing",
    label: "Không tiếp tục",
    colorVar: "var(--chart-5)",
  },
];

const RECOMMENDATION_ORDER: readonly {
  key: keyof ReportSummary["recommendations"];
  colorVar: string;
}[] = [
  { key: "tot", colorVar: "var(--chart-4)" },
  { key: "xem_xet", colorVar: "var(--chart-1)" },
  { key: "pending", colorVar: "var(--chart-3)" },
  { key: "loai", colorVar: "var(--chart-5)" },
];

function formatPercent(count: number, total: number): string {
  if (total <= 0) return "0%";
  return `${String(Math.round((count / total) * 100))}%`;
}

export type SummaryState =
  | { kind: "loading" }
  | { kind: "ready"; summary: ReportSummary }
  | { kind: "forbidden" }
  | { kind: "failed"; message: string };

export function MetricsStrip({
  summaryState,
  navigate,
  onRetry,
}: {
  summaryState: SummaryState;
  navigate: (route: StaffRoute) => void;
  onRetry: () => void;
}) {
  const id = useId();
  const summary = summaryState.kind === "ready" ? summaryState.summary : null;
  const totalApps = summary?.applications ?? 0;

  return (
    <section aria-labelledby={`${id}-metrics`} className="cv-shell-stagger-1">
      <h2 id={`${id}-metrics`} className="sr-only">
        Số liệu hồ sơ
      </h2>

      {summaryState.kind === "loading" && (
        <Card>
          <CardContent className="flex items-center justify-between gap-3 py-5">
            <p
              role="status"
              className="m-0 text-sm font-medium text-muted-foreground"
            >
              Đang đọc số liệu hồ sơ…
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                navigate("reports");
              }}
            >
              Xem báo cáo
            </Button>
          </CardContent>
        </Card>
      )}

      {summaryState.kind === "forbidden" && (
        <Card className="border-border bg-card">
          <CardContent className="py-5">
            <p
              role="status"
              className="m-0 text-sm font-medium text-muted-foreground"
            >
              Chưa có quyền xem số liệu.
            </p>
          </CardContent>
        </Card>
      )}

      {summaryState.kind === "failed" && (
        <Card className="border-destructive/35 bg-destructive-soft">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-5">
            <p
              role="alert"
              className="m-0 text-sm font-medium text-destructive-soft-fg"
            >
              {summaryState.message}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={onRetry}>
                <IconRefresh className="size-4" aria-hidden="true" />
                Thử lại
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  navigate("reports");
                }}
              >
                Xem báo cáo
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {summary && (
        <Card className="overflow-hidden border-border bg-card shadow-[var(--shadow-card)]">
          <div className="grid grid-cols-1 divide-y divide-border sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
            {(
              [
                {
                  id: "total",
                  label: "Tổng hồ sơ ứng tuyển",
                  value: summary.applications,
                  tag: `Đã chấm: ${String(summary.assessments.scored)}`,
                  unknownCount: 0,
                  icon: IconUsers,
                },
                {
                  id: "pending",
                  label: "Chờ chấm điểm",
                  value: summary.assessments.not_assessed,
                  tag: `${formatPercent(summary.assessments.not_assessed, totalApps)} tổng`,
                  unknownCount: summary.assessments.total_unknown,
                  icon: IconClock,
                },
                {
                  id: "interview",
                  label: "Đang phỏng vấn",
                  value: summary.stages.interview,
                  tag: `${formatPercent(summary.stages.interview, totalApps)} tổng`,
                  unknownCount: 0,
                  icon: IconUserCheck,
                },
                {
                  id: "hired",
                  label: "Đã tuyển",
                  value: summary.stages.hired,
                  tag: `${formatPercent(summary.stages.hired, totalApps)} tổng`,
                  unknownCount: 0,
                  icon: IconCheck,
                },
              ] as const
            ).map((metric, idx) => {
              const Icon = metric.icon;
              return (
                <div
                  key={metric.id}
                  className={cn(
                    "flex flex-col justify-between px-5 py-4 transition-colors duration-200 hover:bg-muted/35",
                    idx === 1 && "sm:border-l sm:border-border lg:border-l-0",
                    idx === 2 && "sm:border-t sm:border-border lg:border-t-0",
                    idx === 3 &&
                      "sm:border-t sm:border-l sm:border-border lg:border-t-0 lg:border-l-0",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="m-0 truncate text-xs font-semibold text-muted-foreground">
                      {metric.label}
                    </p>
                    <span
                      aria-hidden="true"
                      className="grid size-7 shrink-0 place-items-center rounded-[var(--radius-badge)] border border-border bg-muted/60 text-muted-foreground"
                    >
                      <Icon className="size-4" stroke={1.75} />
                    </span>
                  </div>

                  <div className="mt-2.5 flex items-baseline justify-between gap-2">
                    <p className="m-0 font-mono text-3xl font-bold tabular-nums text-foreground">
                      {metric.value}
                    </p>
                    {metric.unknownCount > 0 ? (
                      <Badge
                        variant="warning"
                        size="sm"
                        className="font-mono tabular-nums"
                      >
                        Chưa rõ: {metric.unknownCount}
                      </Badge>
                    ) : (
                      <span className="shrink-0 font-mono text-xs font-medium tabular-nums text-muted-foreground">
                        {metric.tag}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </section>
  );
}

export function AnalyticsSection({ summary }: { summary: ReportSummary }) {
  const [funnelView, setFunnelView] = useState<"chart" | "table">("chart");
  const [evalView, setEvalView] = useState<"chart" | "table">("chart");

  const totalApps = summary.applications;
  const stageSegments: DonutSegment[] = STAGE_ORDER.map(
    ({ key, label, colorVar }) => ({
      key,
      label,
      value: summary.stages[key],
      color: colorVar,
    }),
  );

  const recommendationSegments: DonutSegment[] = RECOMMENDATION_ORDER.map(
    ({ key, colorVar }) => ({
      key,
      label: recommendationLabel(key),
      value: summary.recommendations[key],
      color: colorVar,
    }),
  );
  const totalRecommendations = recommendationSegments.reduce(
    (sum, segment) => sum + segment.value,
    0,
  );

  return (
    <div className="cv-shell-stagger-2 grid grid-cols-1 gap-4 lg:grid-cols-12">
      <Card className="border-border bg-card lg:col-span-6">
        <CardHeader className="flex-col gap-3 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2 className="m-0 text-base font-semibold leading-snug text-card-foreground">
              Tiến độ hồ sơ theo giai đoạn
            </h2>
            <InfoHint label="Giải thích biểu đồ giai đoạn">
              Phân bổ toàn bộ {totalApps} hồ sơ ứng tuyển theo từng bước tuyển
              dụng hiện tại. Chuyển sang Bảng số để xem số liệu dạng bảng.
            </InfoHint>
          </div>
          <div
            role="group"
            aria-label="Chế độ xem tiến độ hồ sơ theo giai đoạn"
            className="inline-flex max-w-full shrink-0 flex-wrap items-center gap-x-2 gap-y-2.5 rounded-[var(--radius)] border border-border bg-muted px-1.5 pt-1.5 pb-2"
          >
            <Button
              variant={funnelView === "chart" ? "default" : "ghost"}
              size="sm"
              aria-pressed={funnelView === "chart"}
              className={cn(funnelView === "chart" && "cv-selected-pill-25d")}
              onClick={() => {
                setFunnelView("chart");
              }}
            >
              <IconChartDonut3 className="size-4" aria-hidden="true" />
              <span>Biểu đồ</span>
            </Button>
            <Button
              variant={funnelView === "table" ? "default" : "ghost"}
              size="sm"
              aria-pressed={funnelView === "table"}
              className={cn(funnelView === "table" && "cv-selected-pill-25d")}
              onClick={() => {
                setFunnelView("table");
              }}
            >
              <IconTable className="size-4" aria-hidden="true" />
              <span>Bảng số</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col justify-center">
          {funnelView === "chart" ? (
            <DonutChart
              segments={stageSegments}
              totalLabel="hồ sơ"
              ariaLabel="Biểu đồ tròn số hồ sơ theo từng giai đoạn"
              emptyLabel="Chưa có hồ sơ"
            />
          ) : (
            <Table containerLabel="Bảng phân bổ hồ sơ theo giai đoạn">
              <TableHeader>
                <TableRow>
                  <TableHead>Giai đoạn</TableHead>
                  <TableHead className="text-right">Số hồ sơ</TableHead>
                  <TableHead className="text-right">Tỷ lệ</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {STAGE_ORDER.map(({ key, label }) => (
                  <TableRow key={key}>
                    <TableCell className="font-semibold">{label}</TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {summary.stages[key]}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatPercent(summary.stages[key], totalApps)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card className="border-border bg-card lg:col-span-6">
        <CardHeader className="flex-col gap-3 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2 className="m-0 text-base font-semibold leading-snug text-card-foreground">
              Kết quả đánh giá
            </h2>
            <InfoHint label="Giải thích kết quả đánh giá và AI">
              Tổng hợp từ các hồ sơ nhân viên đã lưu điểm theo bộ tiêu chí đã
              duyệt ({summary.assessments.ai_assisted} bản chấm có tham khảo
              AI). Đề xuất AI chỉ để tham khảo và không được tính là điểm; mức
              “Chưa rõ” không được tính là 0.
            </InfoHint>
          </div>
          <div
            role="group"
            aria-label="Chế độ xem kết quả đánh giá"
            className="inline-flex max-w-full shrink-0 flex-wrap items-center gap-x-2 gap-y-2.5 rounded-[var(--radius)] border border-border bg-muted px-1.5 pt-1.5 pb-2"
          >
            <Button
              variant={evalView === "chart" ? "default" : "ghost"}
              size="sm"
              aria-pressed={evalView === "chart"}
              className={cn(evalView === "chart" && "cv-selected-pill-25d")}
              onClick={() => {
                setEvalView("chart");
              }}
            >
              <IconChartDonut3 className="size-4" aria-hidden="true" />
              <span>Biểu đồ</span>
            </Button>
            <Button
              variant={evalView === "table" ? "default" : "ghost"}
              size="sm"
              aria-pressed={evalView === "table"}
              className={cn(evalView === "table" && "cv-selected-pill-25d")}
              onClick={() => {
                setEvalView("table");
              }}
            >
              <IconTable className="size-4" aria-hidden="true" />
              <span>Bảng số</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col justify-between gap-4">
          {evalView === "chart" ? (
            <DonutChart
              segments={recommendationSegments}
              totalLabel="đánh giá"
              ariaLabel="Biểu đồ tròn kết quả đánh giá hồ sơ"
              emptyLabel="Chưa có kết quả"
            />
          ) : (
            <Table containerLabel="Bảng phân bổ kết quả đánh giá hồ sơ">
              <TableHeader>
                <TableRow>
                  <TableHead>Khuyến nghị</TableHead>
                  <TableHead className="text-right">Số hồ sơ</TableHead>
                  <TableHead className="text-right">Tỷ lệ</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recommendationSegments.map((segment) => (
                  <TableRow key={segment.key}>
                    <TableCell className="font-semibold">
                      {segment.label}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {segment.value}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatPercent(segment.value, totalRecommendations)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          <div className="space-y-1.5 border-t border-border pt-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                <IconCpu
                  className="size-4 text-[var(--brand-text)]"
                  aria-hidden="true"
                />
                Đề xuất AI
              </span>
              <dl className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1">
                <div className="inline-flex items-center gap-1">
                  <dt className="text-muted-foreground">Xong:</dt>
                  <dd className="m-0 font-mono font-semibold tabular-nums text-foreground">
                    {summary.ai_jobs.completed}
                  </dd>
                </div>
                <div className="inline-flex items-center gap-1">
                  <dt className="text-muted-foreground">Đang chạy:</dt>
                  <dd className="m-0 font-mono font-semibold tabular-nums text-foreground">
                    {summary.ai_jobs.queued + summary.ai_jobs.running}
                  </dd>
                </div>
                <div className="inline-flex items-center gap-1">
                  <dt className="text-muted-foreground">Chưa chạy:</dt>
                  <dd className="m-0 font-mono font-semibold tabular-nums text-foreground">
                    {summary.ai_jobs.none}
                  </dd>
                </div>
                <div className="inline-flex items-center gap-1">
                  <dt className="text-muted-foreground">Lỗi:</dt>
                  <dd
                    className={cn(
                      "m-0 font-mono font-semibold tabular-nums",
                      summary.ai_jobs.failed > 0
                        ? "text-destructive-soft-fg"
                        : "text-foreground",
                    )}
                  >
                    {summary.ai_jobs.failed}
                  </dd>
                </div>
              </dl>
            </div>
            <p className="m-0 text-xs text-muted-foreground">
              Đề xuất AI chỉ để tham khảo, không được tính là điểm; mức “Chưa
              rõ” không tính là 0.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
