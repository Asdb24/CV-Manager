import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { IconDeviceFloppy } from "@tabler/icons-react";
import type { AssessmentContext } from "@cv/api-client/assessment";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import { Input } from "@cv/ui/components/ui/input";
import { Label } from "@cv/ui/components/ui/label";
import { RECOMMENDATION_VARIANT, recommendationLabel } from "../../format";
import { TOTAL_UNAVAILABLE_LABEL, totalLabel, totalPreview } from "./draft";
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
  afterSave,
}: {
  context: AssessmentContext;
  review: AssessmentDraft;
  editable: boolean;
  afterSave?: ReactNode;
}) {
  const reasonId = useId();
  const latest = context.history[0] ?? null;
  const savedTotal = latest ? totalLabel(latest.total) : null;
  const revising = context.current_revision > 0;
  const complete = context.criteria.every((c) => c.key in review.draft);
  const missingReason = revising && review.reason.trim() === "";
  const preview = totalLabel(totalPreview(context, review.draft));
  const [reasonOpenedFor, setReasonOpenedFor] = useState<{
    revision: number;
    savedCount: number;
  } | null>(() =>
    revising && review.dirty
      ? { revision: context.current_revision, savedCount: review.savedCount }
      : null,
  );
  const isLatched =
    reasonOpenedFor !== null &&
    reasonOpenedFor.revision === context.current_revision &&
    reasonOpenedFor.savedCount === review.savedCount;
  if (revising && review.dirty && !isLatched) {
    setReasonOpenedFor({
      revision: context.current_revision,
      savedCount: review.savedCount,
    });
  }
  const showControls = !revising || review.dirty || isLatched;
  const [saveState, setSaveState] = useState(() => ({
    showing: showControls,
    baseSavedCount: review.savedCount,
  }));
  if (
    saveState.showing !== showControls ||
    review.savedCount < saveState.baseSavedCount
  ) {
    setSaveState({
      showing: showControls,
      baseSavedCount:
        showControls || review.savedCount < saveState.baseSavedCount
          ? review.savedCount
          : saveState.baseSavedCount,
    });
  }
  const savedHere =
    !showControls &&
    !review.conflict &&
    review.savedCount > saveState.baseSavedCount;
  const savedRef = useRef<HTMLSpanElement>(null);
  const conflictRef = useRef<HTMLParagraphElement>(null);
  const wasShowingControls = useRef(showControls);
  const seenSavedCount = useRef(review.savedCount);
  useEffect(() => {
    if (
      wasShowingControls.current &&
      !showControls &&
      !review.conflict &&
      review.savedCount > seenSavedCount.current
    ) {
      savedRef.current?.focus();
    }
    wasShowingControls.current = showControls;
    if (!showControls || review.savedCount < seenSavedCount.current) {
      seenSavedCount.current = review.savedCount;
    }
  }, [showControls, review.savedCount, review.conflict]);
  const seenConflictCount = useRef(review.conflictCount);
  useEffect(() => {
    if (review.conflictCount > seenConflictCount.current) {
      conflictRef.current?.focus();
    }
    seenConflictCount.current = review.conflictCount;
  }, [review.conflictCount]);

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
              {latest ? (savedTotal ?? TOTAL_UNAVAILABLE_LABEL) : "Chưa chấm"}
            </dd>
          </div>
          <div className="flex flex-col gap-1 border-s border-border ps-3.5">
            <dt className="text-xs font-semibold leading-[1.2] text-muted-foreground">
              Khuyến nghị
            </dt>
            <dd className="m-0 font-bold leading-[1.3] text-foreground tabular-nums">
              {latest ? (
                <Badge variant={RECOMMENDATION_VARIANT[latest.recommendation]}>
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
        {showControls ? (
          <div className="flex flex-auto flex-wrap items-end justify-end gap-x-3 gap-y-2">
            {revising && (
              <div className="grid min-w-0 flex-[1_1_13rem] gap-1">
                <Label htmlFor={reasonId}>
                  Vì sao bạn sửa điểm? (bắt buộc)
                </Label>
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
              disabled={
                !editable || review.saving || !complete || missingReason
              }
              onClick={() => {
                void review.save();
              }}
            >
              <IconDeviceFloppy className="size-4" aria-hidden="true" />
              {revising ? "Lưu điểm đã sửa" : "Lưu đánh giá"}
            </Button>
          </div>
        ) : (
          <div className="flex flex-auto flex-wrap items-center justify-end gap-x-3 gap-y-2">
            {savedHere ? (
              <>
                <span
                  ref={savedRef}
                  tabIndex={-1}
                  className="text-sm font-medium text-success focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  Đã lưu.
                </span>
                {afterSave}
              </>
            ) : (
              <span className="text-sm font-medium text-muted-foreground">
                Đã chấm
              </span>
            )}
          </div>
        )}
      </div>
      {showControls && missingReason && editable && (
        <p className="m-0 text-[0.8125rem] text-muted-foreground">
          Ghi vì sao sửa rồi mới lưu được.
        </p>
      )}
      {review.appliedProposal !== null && (
        <p className="m-0 text-[0.8125rem] text-muted-foreground" role="status">
          Có tham khảo đề xuất AI.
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
      {review.message &&
        (review.conflict ? (
          <p
            ref={conflictRef}
            tabIndex={-1}
            role="alert"
            className="m-0 rounded-[var(--radius)] border border-[color-mix(in_oklab,var(--destructive)_35%,var(--border))] bg-destructive-soft px-3 py-2.5 text-[0.8125rem] font-medium text-destructive-soft-fg focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {review.message}
          </p>
        ) : (
          <p
            role="status"
            className="m-0 text-[0.8125rem] text-muted-foreground"
          >
            {review.message}
          </p>
        ))}
    </div>
  );
}
