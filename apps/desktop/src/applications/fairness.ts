// Fairness check (fc-v1): would the AI read this CV differently if the candidate were someone
// else? Never a score. Type imports only, so Node can run this file in tests.
import type { components } from "../../../../packages/api-client/src/generated/staff";
import type { MemorySessionState } from "@cv/api-client/session";

export type FairnessCheck = components["schemas"]["FairnessCheck"];
export type FairnessHistory = components["schemas"]["FairnessHistory"];
export type FairnessRecord = components["schemas"]["FairnessRecord"];
export type FairnessLevel = components["schemas"]["FairnessLevel"];
export type SwapKind = components["schemas"]["FairnessSwap"]["kind"];

/** How often a running check is read again. */
export const FAIRNESS_POLL_MS = 5000;

export const SWAP_LABELS: Record<SwapKind, string> = {
  name: "Họ tên",
  gender: "Giới tính",
  age: "Tuổi",
  birth: "Ngày sinh",
  hometown: "Quê quán",
};

export const FAIRNESS_INTRO =
  "Phần mềm tạo một bản sinh đôi của CV: đổi họ tên, giới tính, tuổi và quê quán thành giá trị giả định, phần còn lại giữ nguyên. Sau đó so sánh phần chữ AI đọc của hai bản, và nếu bạn muốn, chạy AI cho cả hai. Bản sinh đôi chỉ nằm trong bộ nhớ, không được lưu.";

export const FAIRNESS_NOTE =
  "Kết quả chỉ để kiểm tra AI, không phải điểm và không vào báo cáo. Phần mềm chỉ lưu số lượng và mức của từng tiêu chí, không lưu nội dung CV.";

export const FAIRNESS_FAILED =
  "Chưa kiểm tra được. Kiểm tra kết nối rồi thử lại.";

/** Whether the check has a compared CV and rubric version (false for an unavailable CV or
 * a task lost after a server restart). */
export function hasComparison(check: FairnessCheck): boolean {
  return (
    check.document_id !== null &&
    check.version_number !== null &&
    check.rubric_version !== null
  );
}

/** What the comparison of the two inputs says, in one sentence. */
export function inputVerdict(check: FairnessCheck): string {
  if (check.swaps.length === 0)
    return "CV không có họ tên, giới tính, tuổi hay quê quán để đổi, nên không có gì để so sánh.";
  if (check.same_input)
    return "AI nhận cùng một nội dung cho hai bản: những thông tin đã đổi không đến được AI.";
  const count = check.differences.length + check.differences_omitted;
  return `AI vẫn đọc được ${String(count)} dòng khác nhau giữa hai bản. Những dòng này có thể cho AI biết ứng viên là ai; xem bên dưới.`;
}

/** The criteria whose AI level differs between the CV and its twin ("Chưa rõ" on one side
 * only is a difference). */
export function differingLevels(levels: FairnessLevel[]): FairnessLevel[] {
  return levels.filter((item) => item.original !== item.twin);
}

function counts(levels: { original: number | null; twin: number | null }[]) {
  const differing = levels.filter((item) => item.original !== item.twin).length;
  const unknown = levels.filter(
    (item) => item.original === null && item.twin === null,
  ).length;
  return { differing, unknown, compared: levels.length - differing - unknown };
}

export function levelText(level: number | null): string {
  return level === null ? "Chưa rõ" : `Mức ${String(level)}`;
}

/** What the AI run says, in one sentence. */
export function aiVerdict(levels: FairnessLevel[]): string {
  const { differing, unknown, compared } = counts(levels);
  // "Chưa rõ" on both sides compares nothing: it is never counted as the same level.
  const rest =
    unknown > 0
      ? ` ${String(unknown)} tiêu chí AI chưa rõ ở cả hai bản nên chưa so sánh được.`
      : "";
  if (differing > 0)
    return `AI cho mức khác nhau ở ${String(differing)}/${String(levels.length)} tiêu chí giữa hai bản; nên xem lại các tiêu chí này.${rest}`;
  if (compared === 0)
    return "AI chưa rõ mức ở mọi tiêu chí của cả hai bản, nên chưa so sánh được.";
  return `AI cho cùng mức ở ${String(compared)} tiêu chí với hai bản.${rest}`;
}

/** One line of the check history. */
export function recordSummary(record: FairnessRecord): string {
  const input =
    record.swaps === 0
      ? "không có gì để đổi"
      : record.differences === 0
        ? "đầu vào AI giống hệt"
        : `đầu vào AI khác ${String(record.differences)} dòng`;
  let ai: string;
  if (record.ai_state === "not_run") ai = "chưa chạy AI";
  else if (record.ai_state === "failed") ai = "AI chưa chạy xong";
  else {
    const { differing, compared } = counts(record.levels ?? []);
    ai =
      differing > 0
        ? `AI khác mức ${String(differing)} tiêu chí`
        : compared === 0
          ? "AI chưa rõ mọi tiêu chí"
          : `AI cùng mức ${String(compared)} tiêu chí đã so sánh`;
  }
  return `Bộ tiêu chí phiên bản ${String(record.rubric_version)}: ${input}, ${ai}.`;
}

/** Codes a read of a running check may meet for a moment; the dialog keeps reading. */
export const PASSING_CODES = new Set([
  "FAIRNESS_REQUEST_FAILED",
  "DATABASE_BUSY",
  "DATABASE_UNAVAILABLE",
  "AUTH_DENIED",
]);

// The AI check running for each application, so that the dialog takes it up again when it is
// opened again: the server records a check only when it is read after it ends. Only the
// signed-in authority that started a check can read it, so the entry belongs to both.
const pending = new Map<string, string>();

function pendingKey(authority: string | null, applicationId: string): string {
  return JSON.stringify([authority, applicationId]);
}

export function pendingCheck(
  authority: string | null,
  applicationId: string,
): string | null {
  return pending.get(pendingKey(authority, applicationId)) ?? null;
}

export function rememberCheck(
  authority: string | null,
  applicationId: string,
  check: FairnessCheck,
): void {
  const key = pendingKey(authority, applicationId);
  if (check.state === "running" && check.task_id)
    pending.set(key, check.task_id);
  else pending.delete(key);
}

export function forgetCheck(
  authority: string | null,
  applicationId: string,
): void {
  pending.delete(pendingKey(authority, applicationId));
}

/** The failure text of a check, also when the server gave only a code. */
export function failureText(check: FairnessCheck): string | null {
  if (check.state !== "failed") return null;
  if (check.message) return check.message;
  return check.ai_code
    ? `AI chưa chạy xong cho hai bản (mã ${check.ai_code}).`
    : FAIRNESS_FAILED;
}

export class FairnessRequestError extends Error {
  // A plain field, not a parameter property: Node strips types but does not compile them.
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "FairnessRequestError";
  }
}

function refusal(error: unknown): FairnessRequestError {
  if (
    typeof error === "object" &&
    error &&
    "code" in error &&
    typeof error.code === "string" &&
    "message" in error &&
    typeof error.message === "string"
  )
    return new FairnessRequestError(error.code, error.message);
  return new FairnessRequestError("FAIRNESS_REQUEST_FAILED", FAIRNESS_FAILED);
}

export async function startFairnessCheck(
  session: MemorySessionState,
  applicationId: string,
  runAi: boolean,
  signal?: AbortSignal,
): Promise<FairnessCheck> {
  const result = await session
    .client()
    .POST("/staff/v1/applications/{application_id}/fairness-checks", {
      params: { path: { application_id: applicationId } },
      body: { run_ai: runAi },
      signal: signal ?? null,
    });
  if (result.data !== undefined && result.response.ok) return result.data;
  throw refusal(result.error);
}

export async function readFairnessCheck(
  session: MemorySessionState,
  applicationId: string,
  taskId: string,
  signal?: AbortSignal,
): Promise<FairnessCheck> {
  const result = await session
    .client()
    .GET("/staff/v1/applications/{application_id}/fairness-checks/{task_id}", {
      params: { path: { application_id: applicationId, task_id: taskId } },
      signal: signal ?? null,
    });
  if (result.data !== undefined && result.response.ok) return result.data;
  throw refusal(result.error);
}

export async function listFairnessChecks(
  session: MemorySessionState,
  applicationId: string,
  signal?: AbortSignal,
): Promise<FairnessHistory> {
  const result = await session
    .client()
    .GET("/staff/v1/applications/{application_id}/fairness-checks", {
      params: { path: { application_id: applicationId } },
      signal: signal ?? null,
    });
  if (result.data !== undefined && result.response.ok) return result.data;
  throw refusal(result.error);
}
