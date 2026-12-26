// What the rubric assistant's one live line says. Type-only imports, so Node runs it in tests.
import type { RubricDraftState } from "@cv/api-client/position";

/** One request to the assistant and what became of it. */
export type AssistantTurn = {
  requirement: string;
  draftId: string | null;
  state: RubricDraftState | null;
  error: string | null;
  applied?: boolean | undefined;
  sourcesExcluded?: boolean | undefined;
};

/** True while a sent turn is still queued or running on the server. */
export function isWaitingTurn(turn: AssistantTurn | undefined): boolean {
  return (
    turn?.draftId != null &&
    turn.error === null &&
    (turn.state === null ||
      turn.state.state === "queued" ||
      turn.state.state === "running")
  );
}

/** Draft ids that already finished, so returning to a position does not re-apply them. */
export function completedDraftIds(
  turns: readonly AssistantTurn[] | undefined,
): string[] {
  return (
    turns?.flatMap((turn) =>
      turn.draftId !== null && turn.state?.state === "completed"
        ? [turn.draftId]
        : [],
    ) ?? []
  );
}

export const AI_WEIGHTS_NOTICE =
  "Trọng số do AI gợi ý, sửa nếu khách hàng nêu khác.";

export const ASSISTANT_RUNNING_TEXT =
  "AI đang soạn bản nháp; việc này có thể mất vài phút.";

export function assistantQueueText(queueAhead: number): string {
  return `Đang chờ lượt AI, còn ${String(queueAhead)} việc trước.`;
}

/**
 * The newest turn in one sentence, for a status line that stays in the page: each step is
 * said once as it comes, and the end says what the draft holds. A refusal or a failure says
 * nothing here, as its own alert does.
 */
export function assistantStatus(turn: AssistantTurn | undefined): string {
  if (!turn || turn.error !== null || turn.draftId === null) return "";
  const state = turn.state;
  if (state === null) return "Đã gửi yêu cầu cho AI.";
  switch (state.state) {
    case "queued":
      return assistantQueueText(state.queue_ahead);
    case "running":
      return ASSISTANT_RUNNING_TEXT;
    case "completed":
      return state.result
        ? `AI soạn xong lượt ${String(state.result.turn)}: ${String(state.result.definition.criteria.length)} tiêu chí. ${
            turn.applied
              ? "Đã đưa vào biểu mẫu, kiểm tra rồi duyệt."
              : "Xem lại rồi đưa vào biểu mẫu."
          }`
        : "";
    default:
      return "";
  }
}
