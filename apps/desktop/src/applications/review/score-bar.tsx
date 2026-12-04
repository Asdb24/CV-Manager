import { useId } from "react";
import type { AssessmentContext } from "@cv/api-client/assessment";
import { Button } from "@cv/ui/reference/components/ui/button";
import { Input } from "@cv/ui/reference/components/ui/input";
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
  const revising = context.current_revision > 0;
  const complete = context.criteria.every((c) => c.key in review.draft);
  const missingReason = revising && review.reason.trim() === "";
  const preview = totalLabel(totalPreview(context, review.draft));

  return (
    <div
      className="score-bar"
      role="group"
      aria-label="Tổng điểm và lưu đánh giá"
    >
      <dl className="score-bar-summary">
        <div>
          <dt>Tổng điểm đã lưu</dt>
          <dd>
            {latest
              ? (totalLabel(latest.total) ?? "Chưa đủ dữ kiện để tính tổng")
              : "Chưa chấm"}
          </dd>
        </div>
        <div>
          <dt>Khuyến nghị</dt>
          <dd>{latest ? recommendationLabel(latest.recommendation) : "—"}</dd>
        </div>
        {review.dirty && (
          <div className="score-bar-draft">
            <dt>Bản đang sửa</dt>
            <dd>
              {preview
                ? `Tạm tính ${preview}`
                : "Còn tiêu chí Chưa rõ nên chưa tính tổng"}{" "}
              · chưa lưu
            </dd>
          </div>
        )}
      </dl>
      <div className="score-bar-actions">
        {revising && (
          <div className="score-bar-reason">
            <label htmlFor={reasonId}>Lý do sửa đánh giá</label>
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
          disabled={!editable || review.saving || !complete || missingReason}
          onClick={() => {
            void review.save();
          }}
        >
          {revising ? "Lưu phiên bản mới" : "Lưu đánh giá"}
        </Button>
      </div>
      {missingReason && editable && review.dirty && (
        <p className="score-bar-note">
          Nhập lý do sửa đánh giá để lưu phiên bản mới.
        </p>
      )}
      {review.appliedProposal !== null && (
        <p className="score-bar-note" role="status">
          Đang lưu kèm đề xuất AI. Tiêu chí có mức khác AI được ghi vào lịch sử
          là nhân viên đã sửa đề xuất; ghi lý do là tùy chọn.
        </p>
      )}
      {review.overrideError && (
        <p role="alert" className="application-feedback">
          {review.overrideError}
        </p>
      )}
      {review.message && (
        <p role="status" className="score-bar-note">
          {review.message}
        </p>
      )}
    </div>
  );
}
