// What the rubric assistant's one live line says. Type-only imports, so Node runs it in tests.
import type { RubricDraftState } from "@cv/api-client/position";

/** One request to the assistant and what became of it. */
export type AssistantTurn = {
  requirement: string;
  draftId: string | null;
  state: RubricDraftState | null;
  error: string | null;
};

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
      return `Đang chờ lượt chạy AI (còn ${String(state.queue_ahead)} việc trước).`;
    case "running":
      return "AI đang soạn bản nháp; việc này có thể mất vài phút.";
    case "completed":
      return state.result
        ? `AI đã soạn xong bản nháp lượt ${String(state.result.turn)}: ${String(state.result.definition.criteria.length)} tiêu chí. Nhân viên xem lại rồi tự quyết định có đưa vào biểu mẫu hay không.`
        : "";
    default:
      return "";
  }
}
