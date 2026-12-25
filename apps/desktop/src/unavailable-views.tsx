import type { MemorySessionState } from "@cv/api-client/session";
import { IconInfoCircle, IconUsers } from "@tabler/icons-react";
import { Button } from "@cv/ui/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@cv/ui/components/ui/card";
import { CompareBar, useCompareSelection } from "./compare/selection";
import { ReportTable } from "./reports/table";
import { useReportRows } from "./reports/use-rows";

/** The review route without an application: every application, each one a link to its review. */
export function ReviewStart({
  session,
  openCandidates,
  openPositions,
}: {
  session: MemorySessionState | undefined;
  openCandidates: () => void;
  openPositions?: (() => void) | undefined;
}) {
  const { state, retry } = useReportRows(session, null);
  const { chosen, select, refused, clear } = useCompareSelection(
    state.kind === "ready" ? state.rows : [],
  );

  return (
    <section
      data-cv-screen=""
      aria-label="Chọn hồ sơ để chấm điểm"
      className="space-y-3"
    >
      <Card>
        <CardHeader className="flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="m-0 text-base font-semibold leading-snug text-card-foreground">
              Chọn hồ sơ để chấm điểm
            </h2>
            <CardDescription className="mt-1">
              Bấm “Chấm điểm” ở hồ sơ cần chấm. Màn hình chấm điểm đặt CV bên
              cạnh bảng chấm theo tiêu chí và đề xuất AI.
            </CardDescription>
          </div>
          <Button variant="outline" onClick={openCandidates}>
            <IconUsers className="size-4" aria-hidden="true" />
            Mở danh sách ứng viên
          </Button>
        </CardHeader>

        <CardContent className="space-y-3.5">
          {state.kind === "loading" && (
            <p
              role="status"
              className="m-0 rounded-[var(--radius)] border border-border bg-muted/50 px-4 py-3 text-sm text-muted-foreground"
            >
              Đang tải hồ sơ ứng tuyển…
            </p>
          )}

          {state.kind === "failed" && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-destructive/35 bg-destructive-soft p-4"
            >
              <p className="m-0 text-sm font-medium text-destructive-soft-fg">
                {state.message}
              </p>
              <Button variant="outline" onClick={retry}>
                Thử lại
              </Button>
            </div>
          )}

          {state.kind === "ready" &&
            (state.rows.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-muted/45 px-4 py-5">
                <p className="m-0 text-sm text-muted-foreground">
                  Chưa có CV nào để chấm. Mở một vị trí rồi bấm Nạp CV.
                </p>
                {openPositions && (
                  <Button variant="outline" size="sm" onClick={openPositions}>
                    Mở vị trí tuyển dụng
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {state.rows.length >= 2 && (
                  <CompareBar chosen={chosen} clear={clear} refused={refused} />
                )}
                <ReportTable
                  rows={state.rows}
                  showPosition
                  label="Hồ sơ ứng tuyển có thể chấm điểm"
                  select={state.rows.length >= 2 ? select : undefined}
                />
              </div>
            ))}

          <div className="flex items-start gap-2.5 border-t border-border pt-3 text-xs text-muted-foreground">
            <IconInfoCircle
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
            <p className="m-0">
              Chỉ bản đánh giá do nhân viên lưu mới được tính điểm. Mức “Chưa
              rõ” không được tính là 0 và kết quả đánh giá không tự chuyển giai
              đoạn.
            </p>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
