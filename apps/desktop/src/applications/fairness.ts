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

/** What the comparison of the two inputs says, in one sentence. */
export function inputVerdict(check: FairnessCheck): string {
  if (check.swaps.length === 0)
    return "CV không có họ tên, giới tính, tuổi hay quê quán để đổi, nên không có gì để so sánh.";
  if (check.same_input)
    return "AI nhận cùng một nội dung cho hai bản: những thông tin đã đổi không đến được AI.";
  const count = check.differences.length + check.differences_omitted;
  return `AI vẫn đọc được ${String(count)} dòng khác nhau giữa hai bản. Những dòng này có thể cho AI biết ứng viên là ai; xem bên dưới.`;
}

/** The criteria whose AI level differs between the CV and its twin. */
export function differingLevels(levels: FairnessLevel[]): FairnessLevel[] {
  return levels.filter((item) => item.original !== item.twin);
}

export function levelText(level: number | null): string {
  return level === null ? "Chưa rõ" : `Mức ${String(level)}`;
}

/** What the AI run says, in one sentence. */
export function aiVerdict(levels: FairnessLevel[]): string {
  const differing = differingLevels(levels).length;
  return differing === 0
    ? `AI cho cùng mức ở cả ${String(levels.length)} tiêu chí với hai bản.`
    : `AI cho mức khác nhau ở ${String(differing)}/${String(levels.length)} tiêu chí giữa hai bản; nên xem lại các tiêu chí này.`;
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
    const levels = record.levels ?? [];
    const differing = levels.filter((item) => item.original !== item.twin);
    ai =
      differing.length === 0
        ? "AI cùng mức mọi tiêu chí"
        : `AI khác mức ${String(differing.length)} tiêu chí`;
  }
  return `Bộ tiêu chí phiên bản ${String(record.rubric_version)}: ${input}, ${ai}.`;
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
