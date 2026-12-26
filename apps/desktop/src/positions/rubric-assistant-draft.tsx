import type { RubricDraftResult } from "@cv/api-client/position";
import { UiStateNotice } from "@cv/ui";
import { Badge } from "@cv/ui/components/ui/badge";
import { Button } from "@cv/ui/components/ui/button";
import type { AssistantTurn } from "./assistant-status";
import { qualityErrors } from "./quality";

export function DraftSummary({
  result,
  applied,
  disabled,
  onApply,
}: {
  result: RubricDraftResult;
  applied: boolean;
  disabled: boolean;
  onApply: () => void;
}) {
  const errors = qualityErrors(result.quality.issues, result.definition);
  const warnings = result.quality.issues.filter(
    (issue) => issue.severity === "warning",
  );
  return (
    <div className="mt-2 grid gap-3 rounded-[var(--radius,0.5rem)] border border-border bg-muted/30 p-3.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 font-semibold text-foreground">
          Bản nháp lượt{" "}
          <span className="font-mono tabular-nums">{result.turn}</span>:{" "}
          <span className="font-mono tabular-nums">
            {result.definition.criteria.length}
          </span>{" "}
          tiêu chí, tổng trọng số{" "}
          <span className="font-mono tabular-nums">
            {result.quality.weight_total}
          </span>
          .
        </p>
        <Badge variant="estimate">Đề xuất AI — cần duyệt</Badge>
      </div>
      <ul className="m-0 grid list-disc gap-1 pl-5 text-foreground">
        {result.definition.criteria.map((criterion) => (
          <li key={criterion.key}>
            {criterion.title}: trọng số{" "}
            <span className="font-mono tabular-nums">{criterion.weight}</span>
            {criterion.mandatory ? ", bắt buộc" : ""}
          </li>
        ))}
      </ul>
      <p className="m-0 text-xs font-medium text-warning">
        Trọng số AI gợi ý, khách hàng chưa xác nhận: sửa trong biểu mẫu nếu
        khách hàng nêu khác.
      </p>
      {result.notes_vi && (
        <p className="m-0 text-sm text-muted-foreground">
          Ghi chú của AI: {result.notes_vi}
        </p>
      )}
      {errors.length > 0 && (
        <div
          role="alert"
          className="rounded-[var(--radius,0.5rem)] border border-destructive/35 bg-destructive-soft p-3 text-sm text-destructive-soft-fg"
        >
          <p className="m-0 font-semibold">
            {applied
              ? "Bổ sung trong biểu mẫu trước khi duyệt:"
              : "Bấm “Đưa vào biểu mẫu”, rồi bổ sung trong biểu mẫu trước khi duyệt:"}
          </p>
          <ul className="mt-1 mb-0 list-disc pl-5">
            {errors.map(({ code, text }) => (
              <li key={code}>{text}</li>
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <p className="m-0 text-xs font-medium text-warning">
          {warnings.length} cảnh báo cần nhân viên xem lại và xác nhận trong
          biểu mẫu.
        </p>
      )}
      <div>
        <Button type="button" disabled={disabled} onClick={onApply}>
          {applied ? "Đưa lại vào biểu mẫu" : "Đưa vào biểu mẫu"}
        </Button>
      </div>
    </div>
  );
}

export function AssistantTurnItem({
  turn,
  disabled,
  itemRef,
  onApply,
}: {
  turn: AssistantTurn;
  disabled: boolean;
  itemRef: (item: HTMLLIElement | null) => void;
  onApply: (result: RubricDraftResult) => void;
}) {
  return (
    <li
      tabIndex={-1}
      ref={itemRef}
      className="rounded-[var(--radius,0.5rem)] border border-border bg-card p-3.5 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <p className="m-0 text-sm text-foreground">
        <strong>Bạn:</strong> {turn.requirement}
      </p>
      {turn.error && (
        <UiStateNotice kind="error" className="mt-2 mb-0" title={turn.error} />
      )}
      {turn.draftId && turn.state === null && !turn.error && (
        <UiStateNotice
          kind="loading"
          live={false}
          className="mt-2 mb-0"
          title="Đã gửi yêu cầu cho AI."
        />
      )}
      {turn.state?.state === "queued" && (
        <UiStateNotice
          kind="loading"
          live={false}
          className="mt-2 mb-0"
          title={`Đang chờ lượt chạy AI (còn ${String(turn.state.queue_ahead)} việc trước).`}
        />
      )}
      {turn.state?.state === "running" && (
        <UiStateNotice
          kind="loading"
          live={false}
          className="mt-2 mb-0"
          title="AI đang soạn bản nháp; việc này có thể mất vài phút."
        />
      )}
      {(turn.state?.state === "failed" || turn.state?.state === "expired") && (
        <UiStateNotice
          kind="error"
          className="mt-2 mb-0"
          title={turn.state.message ?? "AI chưa soạn được bản nháp."}
        />
      )}
      {turn.state?.state === "completed" && turn.state.result && (
        <DraftSummary
          result={turn.state.result}
          applied={turn.applied === true}
          disabled={disabled}
          onApply={() => {
            if (turn.state?.result) {
              onApply(turn.state.result);
            }
          }}
        />
      )}
    </li>
  );
}
