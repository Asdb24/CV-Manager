import { useId } from "react";
import {
  IconCheck,
  IconClock,
  IconCpu,
  IconRefresh,
  IconUserCheck,
  IconUsers,
} from "@tabler/icons-react";
import type { ApplicationStage } from "@cv/api-client/application";
import type { ReportSummary } from "@cv/api-client/report";
import type { StaffRoute } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
import {
  DonutChart,
  type DonutSegment,
} from "@cv/ui/components/ui/donut-chart";
import { InfoHint } from "@cv/ui/components/ui/info-hint";
import { cn } from "@cv/ui/lib/utils";
import { stageLabels } from "../applications/commands";
import { recommendationLabel } from "../format";

const STAGE_ORDER: readonly { key: ApplicationStage; colorVar: string }[] = [
  { key: "received", colorVar: "var(--chart-1)" },
  { key: "evaluating", colorVar: "var(--chart-2)" },
  { key: "interview", colorVar: "var(--chart-3)" },
  { key: "hired", colorVar: "var(--chart-4)" },
  { key: "not_continuing", colorVar: "var(--chart-5)" },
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
              const cellClassName = cn(
                "flex flex-col justify-between px-5 py-4 transition-colors duration-200 hover:bg-muted/35",
                idx === 1 && "sm:border-l sm:border-border lg:border-l-0",
                idx === 2 && "sm:border-t sm:border-border lg:border-t-0",
                idx === 3 &&
                  "sm:border-t sm:border-l sm:border-border lg:border-t-0 lg:border-l-0",
              );
              const content = (
                <>
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-muted-foreground">
                      {metric.label}
                    </span>
                    <span
                      aria-hidden="true"
                      className="grid size-7 shrink-0 place-items-center rounded-[var(--radius-badge)] border border-border bg-muted/60 text-muted-foreground"
                    >
                      <Icon className="size-4" stroke={1.75} />
                    </span>
                  </span>

                  <span className="mt-2.5 flex w-full items-baseline justify-between gap-2">
                    <span className="font-mono text-3xl font-bold tabular-nums text-foreground">
                      {metric.value}
                    </span>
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
                  </span>
                </>
              );

              if (metric.id === "pending") {
                return (
                  <button
                    key={metric.id}
                    type="button"
                    aria-label={`Chờ chấm điểm: ${String(summary.assessments.not_assessed)}. Mở danh sách chờ chấm`}
                    onClick={() => {
                      navigate("review");
                    }}
                    className={cn(
                      cellClassName,
                      "w-full cursor-pointer bg-transparent text-left hover:bg-accent/55 focus-visible:outline-[3px] focus-visible:outline-offset-[-3px] focus-visible:outline-ring",
                    )}
                  >
                    {content}
                  </button>
                );
              }

              return (
                <div key={metric.id} className={cellClassName}>
                  {content}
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
  const totalApps = summary.applications;
  const stageSegments: DonutSegment[] = STAGE_ORDER.map(
    ({ key, colorVar }) => ({
      key,
      label: stageLabels[key],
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

  const showAiJobs =
    summary.ai_jobs.running + summary.ai_jobs.queued + summary.ai_jobs.failed >
    0;

  return (
    <div className="cv-shell-stagger-2 grid grid-cols-1 gap-4 lg:grid-cols-12">
      <Card className="border-border bg-card lg:col-span-6">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 pb-4">
          <div className="flex grow basis-44 items-center gap-1.5">
            <h2 className="m-0 text-base font-semibold leading-snug text-card-foreground">
              Tiến độ hồ sơ theo giai đoạn
            </h2>
            <InfoHint label="Giải thích biểu đồ giai đoạn">
              Phân bổ toàn bộ {totalApps} hồ sơ ứng tuyển theo từng bước tuyển
              dụng hiện tại.
            </InfoHint>
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col justify-center">
          <DonutChart
            segments={stageSegments}
            totalLabel="hồ sơ"
            ariaLabel="Biểu đồ tròn số hồ sơ theo từng giai đoạn"
            emptyLabel="Chưa có hồ sơ"
          />
        </CardContent>
      </Card>

      <Card className="border-border bg-card lg:col-span-6">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 pb-4">
          <div className="flex grow basis-44 items-center gap-1.5">
            <h2 className="m-0 text-base font-semibold leading-snug text-card-foreground">
              Kết quả đánh giá
            </h2>
            <InfoHint label="Giải thích kết quả đánh giá và AI">
              Tổng hợp từ các hồ sơ nhân viên đã lưu điểm theo bộ tiêu chí đã
              duyệt ({summary.assessments.ai_assisted} bản chấm có tham khảo
              AI).
            </InfoHint>
          </div>
        </CardHeader>
        <CardContent
          className={cn(
            "flex flex-1 flex-col gap-4",
            showAiJobs ? "justify-between" : "justify-center",
          )}
        >
          <DonutChart
            segments={recommendationSegments}
            totalLabel="đánh giá"
            ariaLabel="Biểu đồ tròn kết quả đánh giá hồ sơ"
            emptyLabel="Chưa có kết quả"
          />

          {showAiJobs && (
            <div className="border-t border-border pt-3 text-xs">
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
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
