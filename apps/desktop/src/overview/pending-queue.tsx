import { useMemo, useState } from "react";
import { IconArrowRight } from "@tabler/icons-react";
import type { ReportRow } from "@cv/api-client/report";
import type { StaffRoute } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Card, CardContent, CardHeader } from "@cv/ui/components/ui/card";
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
import { candidateName } from "../applications/blind";
import { reviewHash } from "../applications/review-route";
import { useBlindScoring } from "../applications/review/blind-pane";
import { candidateInitials } from "../candidates/detail";
import { AI_JOB_STATE_LABELS, openReviewLabel } from "../format";
import { hasPendingAiProposal } from "../reports/row-filter";
import {
  EmptyApplicationsNotice,
  UNREAD_APPLICATIONS_MESSAGE,
} from "./empty-applications";
import type { SummaryState } from "./metrics-strip";

const scoreFormat = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export type RowsState =
  | { kind: "loading" }
  | { kind: "ready"; rows: ReportRow[] }
  | { kind: "forbidden" }
  | { kind: "failed"; message: string };

export function PendingQueueCard({
  rowsState,
  rows,
  pendingRows,
  summaryState,
  navigate,
  openReview,
  onOpenCandidates,
  onRetry,
}: {
  rowsState: RowsState;
  rows: ReportRow[];
  pendingRows: ReportRow[];
  summaryState: SummaryState;
  navigate: (route: StaffRoute) => void;
  openReview: (applicationId: string) => void;
  onOpenCandidates: () => void;
  onRetry: () => void;
}) {
  const blindOn = useBlindScoring();
  const [queueTab, setQueueTab] = useState<"pending" | "ai" | "top">("pending");
  const summary = summaryState.kind === "ready" ? summaryState.summary : null;
  const counts = summary?.assessments ?? null;
  const aiCompleted = summary?.ai_jobs.completed ?? null;

  const aiCompletedRows = useMemo(
    () => rows.filter((row) => row.ai_job_state === "completed"),
    [rows],
  );
  const scoredRows = useMemo(
    () => rows.filter((row) => row.assessment && row.assessment.total !== null),
    [rows],
  );

  const queueRows = useMemo(() => {
    const source =
      queueTab === "pending"
        ? pendingRows
        : queueTab === "ai"
          ? aiCompletedRows
          : scoredRows;
    return source.slice(0, 6);
  }, [queueTab, pendingRows, aiCompletedRows, scoredRows]);

  if (rowsState.kind === "forbidden") {
    return (
      <Card className="cv-shell-stagger-3">
        <CardContent className="py-5">
          <p
            role="status"
            className="m-0 text-sm font-medium text-muted-foreground"
          >
            Chưa có quyền xem danh sách hồ sơ.
          </p>
        </CardContent>
      </Card>
    );
  }

  const showLoading =
    rowsState.kind === "loading" ||
    (rowsState.kind === "ready" &&
      rows.length === 0 &&
      summaryState.kind === "loading");
  const errorMessage =
    rowsState.kind === "failed"
      ? rowsState.message
      : rowsState.kind === "ready" && rows.length === 0
        ? summaryState.kind === "failed"
          ? summaryState.message
          : summaryState.kind === "forbidden"
            ? UNREAD_APPLICATIONS_MESSAGE
            : null
        : null;

  return (
    <Card className="cv-shell-stagger-3">
      <CardHeader className="flex-col gap-3 pb-4 2xl:flex-row 2xl:items-center 2xl:justify-between">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="m-0 text-base font-semibold leading-snug text-card-foreground">
            Hồ sơ đang chờ chấm
          </h2>
          <InfoHint label="Hướng dẫn danh sách hồ sơ đang chờ chấm">
            Chọn một hồ sơ để mở màn hình đọc CV và chấm điểm trực tiếp theo bộ
            tiêu chí đã duyệt.
          </InfoHint>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div
            role="group"
            aria-label="Lọc danh sách hồ sơ cần xử lý"
            className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-2.5 rounded-[var(--radius)] border border-border bg-muted px-1.5 pt-1.5 pb-2"
          >
            <Button
              variant={queueTab === "pending" ? "default" : "ghost"}
              size="sm"
              aria-pressed={queueTab === "pending"}
              className={cn(queueTab === "pending" && "cv-selected-pill-25d")}
              onClick={() => {
                setQueueTab("pending");
              }}
            >
              <span>
                Chờ chấm
                {counts
                  ? ` (${String(counts.not_assessed + counts.total_unknown)})`
                  : ""}
              </span>
            </Button>
            <Button
              variant={queueTab === "ai" ? "default" : "ghost"}
              size="sm"
              aria-pressed={queueTab === "ai"}
              className={cn(queueTab === "ai" && "cv-selected-pill-25d")}
              onClick={() => {
                setQueueTab("ai");
              }}
            >
              <span>Có đề xuất AI</span>
            </Button>
            <Button
              variant={queueTab === "top" ? "default" : "ghost"}
              size="sm"
              aria-pressed={queueTab === "top"}
              className={cn(queueTab === "top" && "cv-selected-pill-25d")}
              onClick={() => {
                setQueueTab("top");
              }}
            >
              <span>
                Điểm cao nhất
                {counts ? ` (${String(counts.scored)})` : ""}
              </span>
            </Button>
          </div>
          <Button
            variant="outline"
            onClick={() => {
              navigate("review");
            }}
          >
            Xem tất cả
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {showLoading && (
          <p
            role="status"
            className="m-0 rounded-[var(--radius)] border border-border bg-muted/45 px-4 py-5 text-sm text-muted-foreground"
          >
            Đang tải danh sách hồ sơ…
          </p>
        )}

        {errorMessage !== null && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft p-4"
          >
            <p className="m-0 text-sm font-medium text-destructive-soft-fg">
              {errorMessage}
            </p>
            <Button variant="outline" size="sm" onClick={onRetry}>
              Thử lại
            </Button>
          </div>
        )}

        {rowsState.kind === "ready" &&
          rows.length === 0 &&
          summaryState.kind === "ready" && (
            <EmptyApplicationsNotice
              lockedByConsent={summaryState.summary.locked_by_consent}
              onOpenCandidates={onOpenCandidates}
              onOpenPositions={() => {
                navigate("positions");
              }}
            />
          )}

        {rowsState.kind === "ready" &&
          rows.length > 0 &&
          queueRows.length === 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-muted/45 px-4 py-5">
              <p className="m-0 text-sm text-muted-foreground">
                {queueTab === "ai" && aiCompleted !== 0
                  ? "Chưa có hồ sơ có đề xuất AI trong số hồ sơ đã tải ở đây. Mở mục Báo cáo để xem toàn bộ."
                  : "Không có hồ sơ nào trong bộ lọc này."}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  navigate("positions");
                }}
              >
                Mở vị trí tuyển dụng
              </Button>
            </div>
          )}

        {rowsState.kind === "ready" && queueRows.length > 0 && (
          <Table containerLabel="Danh sách hồ sơ đang chờ chấm">
            <TableHeader>
              <TableRow>
                <TableHead>Ứng viên</TableHead>
                <TableHead>Vị trí &amp; Công ty</TableHead>
                <TableHead>Giai đoạn</TableHead>
                <TableHead>Điểm đã chấm</TableHead>
                <TableHead>Trạng thái AI</TableHead>
                <TableHead className="text-right">Thao tác</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {queueRows.map((row) => {
                const displayName = candidateName(
                  row,
                  blindOn,
                  "Chưa xác định",
                );
                const numericScore =
                  row.assessment?.total != null
                    ? Number(row.assessment.total)
                    : null;
                const reviewHref = `#${reviewHash(row.application_id)}`;
                const actionLabel = openReviewLabel(hasPendingAiProposal(row));

                return (
                  <TableRow key={row.application_id}>
                    <TableCell className="min-w-[12rem] max-w-[18rem] whitespace-normal [overflow-wrap:anywhere]">
                      <div className="flex items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className="grid size-8 shrink-0 place-items-center rounded-[var(--radius)] border border-border bg-muted font-mono text-xs font-bold text-foreground"
                        >
                          {blindOn ? "UV" : candidateInitials(displayName)}
                        </span>
                        <div className="min-w-0">
                          <p className="m-0 font-semibold text-foreground [overflow-wrap:anywhere]">
                            {displayName}
                          </p>
                          {row.rubric_version !== null && (
                            <p className="m-0 font-mono text-xs text-muted-foreground">
                              Bộ tiêu chí v{row.rubric_version}
                            </p>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="min-w-[200px] whitespace-normal [overflow-wrap:anywhere]">
                      <p className="m-0 font-medium text-foreground">
                        {row.position_title}
                      </p>
                      <p className="m-0 text-xs text-muted-foreground">
                        {row.company_name}
                      </p>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Badge variant="secondary" className="whitespace-nowrap">
                        {row.stage_label}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-mono font-semibold tabular-nums">
                      {row.assessment ? (
                        numericScore !== null &&
                        Number.isFinite(numericScore) ? (
                          <div className="space-y-1">
                            <span>{scoreFormat.format(numericScore)} / 5</span>
                            <div
                              className="flex w-20 gap-0.5"
                              aria-hidden="true"
                            >
                              {[1, 2, 3, 4, 5].map((seg) => (
                                <span
                                  key={seg}
                                  className={cn(
                                    "h-1 flex-1 rounded-[2px]",
                                    seg <= Math.round(numericScore)
                                      ? "bg-[var(--brand-mark)]"
                                      : "bg-muted",
                                  )}
                                />
                              ))}
                            </div>
                          </div>
                        ) : (
                          <Badge variant="warning">Chưa xác định</Badge>
                        )
                      ) : (
                        <span className="font-sans text-xs font-medium text-muted-foreground">
                          Chưa chấm
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {row.ai_job_state ? (
                        <Badge
                          className="whitespace-nowrap"
                          variant={
                            row.ai_job_state === "completed"
                              ? "accent"
                              : row.ai_job_state === "failed"
                                ? "destructive"
                                : "warning"
                          }
                        >
                          {AI_JOB_STATE_LABELS[row.ai_job_state]}
                        </Badge>
                      ) : (
                        <Badge variant="secondary">Chưa chạy AI</Badge>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      <Button asChild size="sm" variant="outline">
                        <a
                          href={reviewHref}
                          aria-label={`${actionLabel} — Mở màn hình chấm điểm của ${displayName}`}
                          onClick={(event) => {
                            if (
                              event.metaKey ||
                              event.ctrlKey ||
                              event.shiftKey ||
                              event.altKey
                            )
                              return;
                            event.preventDefault();
                            openReview(row.application_id);
                          }}
                        >
                          {actionLabel}
                          <IconArrowRight
                            className="size-4"
                            aria-hidden="true"
                          />
                        </a>
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
