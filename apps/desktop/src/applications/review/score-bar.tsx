import { useId } from "react";
import { IconDeviceFloppy } from "@tabler/icons-react";
import type { AssessmentContext } from "@cv/api-client/assessment";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { recommendationLabel } from "../../format";
import { totalLabel, totalPreview } from "./draft";
import type { AssessmentDraft } from "./use-assessment-draft";

/**
 * Always in view under the criteria: the saved total and recommendation, what the draft
 * would give, the revision reason and the save button. The server computes the total and
 * the recommendation on save; the preview only mirrors its rule.
 */
export function ScoreBar({
  context,
  review,
  editable,
}: {
  context: AssessmentContext;
  review: AssessmentDraft;
  editable: boolean;
}) {
  const reasonId = useId();
  const latest = context.history[0] ?? null;
  const savedTotal = latest ? totalLabel(latest.total) : null;
  const revising = context.current_revision > 0;
  const complete = context.criteria.every((c) => c.key in review.draft);
  const missingReason = revising && review.reason.trim() === "";
  const preview = totalLabel(totalPreview(context, review.draft));

  return (
    <div
      className="sticky bottom-0 z-[12] mt-2 grid min-w-0 grid-cols-1 gap-2 rounded-[var(--radius-card)] border border-border bg-[color-mix(in_oklab,var(--muted)_88%,var(--card))] px-3.5 py-3 shadow-[var(--shadow-card)] forced-colors:border-[CanvasText]"
      role="group"
      aria-label="Tổng điểm và lưu đánh giá"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
        <dl className="m-0 flex flex-wrap items-start gap-x-4 gap-y-2">
          <div className="flex flex-col gap-1">
            <dt className="text-xs font-semibold leading-[1.2] text-muted-foreground">
              Tổng điểm đã lưu
            </dt>
            <dd
              className={
                savedTotal
                  ? "m-0 font-mono text-base font-bold leading-[1.3] text-foreground tabular-nums"
                  : "m-0 text-sm font-semibold leading-[1.3] text-muted-foreground"
              }
            >
              {latest
                ? (savedTotal ?? "Chưa đủ dữ kiện để tính tổng")
                : "Chưa chấm"}
            </dd>
          </div>
          <div className="flex flex-col gap-1 border-s border-border ps-3.5">
            <dt className="text-xs font-semibold leading-[1.2] text-muted-foreground">
              Khuyến nghị
            </dt>
            <dd className="m-0 font-bold leading-[1.3] text-foreground tabular-nums">
              {latest ? (
                <Badge
                  variant={
                    latest.recommendation === "tot"
                      ? "success"
                      : latest.recommendation === "loai"
                        ? "destructive"
                        : latest.recommendation === "pending"
                          ? "warning"
                          : "accent"
                  }
                >
                  {recommendationLabel(latest.recommendation)}
                </Badge>
              ) : (
                "—"
              )}
            </dd>
          </div>
          {review.dirty && (
            <div className="flex flex-col gap-1 border-s border-border ps-3.5">
              <dt className="text-xs font-semibold leading-[1.2] text-muted-foreground">
                Bản đang sửa
              </dt>
              <dd className="m-0 font-bold leading-[1.3] text-[var(--brand-text)] tabular-nums">
                {preview
                  ? `Tạm tính ${preview}`
                  : "Còn tiêu chí Chưa rõ nên chưa tính tổng"}{" "}
                · chưa lưu
              </dd>
            </div>
          )}
        </dl>
        <div className="flex flex-auto flex-wrap items-end justify-end gap-x-3 gap-y-2">
          {revising && (
            <div className="grid min-w-0 flex-[1_1_13rem] gap-1">
              <Label htmlFor={reasonId}>Lý do sửa đánh giá</Label>
              <Input
                id={reasonId}
                value={review.reason}
                maxLength={context.reason_characters}
                disabled={!editable || review.saving}
                onChange={(event) => {
                  review.setReason(event.target.value);
                }}
              />
            </div>
          )}
          <Button
            type="button"
            size="sm"
            className="shrink-0"
            disabled={!editable || review.saving || !complete || missingReason}
            onClick={() => {
              void review.save();
            }}
          >
            <IconDeviceFloppy className="size-4" aria-hidden="true" />
            {revising ? "Lưu phiên bản mới" : "Lưu đánh giá"}
          </Button>
        </div>
      </div>
      {missingReason && editable && review.dirty && (
        <p className="m-0 text-[0.8125rem] text-muted-foreground">
          Nhập lý do sửa đánh giá để lưu phiên bản mới.
        </p>
      )}
      {review.appliedProposal !== null && (
        <p className="m-0 text-[0.8125rem] text-muted-foreground" role="status">
          Đang lưu kèm đề xuất AI. Tiêu chí có mức khác AI được ghi vào lịch sử
          là nhân viên đã sửa đề xuất; ghi lý do là tùy chọn.
        </p>
      )}
      {review.overrideError && (
        <p
          role="alert"
          className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg"
        >
          {review.overrideError}
        </p>
      )}
      {review.message && (
        <p role="status" className="m-0 text-[0.8125rem] text-muted-foreground">
          {review.message}
        </p>
      )}
    </div>
  );
}
