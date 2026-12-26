import type { components } from "../../../../packages/api-client/src/generated/staff";
import { outcomeUnknown } from "@cv/api-client/retry";
import type { MemorySessionState } from "@cv/api-client/session";
import { LOCAL_AI_UNAVAILABLE_REASONS } from "../local-ai-reasons";
import { IntakeError } from "./orchestrator";

export type ScreeningItemJobs = components["schemas"]["ScreeningItemJobs"];

type Result<T> = { data?: T; error?: unknown; response: Response };

const lost =
  "Chưa nhận được kết quả. Kiểm tra kết nối rồi thử lại cùng thao tác.";

/** Every refusal becomes an IntakeError with the API's code and message; a
 * candidate's first field message or local-AI reason is added so the row says what to fix. */
function received<T>(result: Result<T>): T {
  if (result.response.ok && result.data !== undefined) return result.data;
  const record = result.error as
    | {
        code?: unknown;
        message?: unknown;
        reason?: unknown;
        errors?: { message?: unknown }[] | null;
      }
    | undefined;
  const code =
    typeof record?.code === "string" ? record.code : "SCREENING_REQUEST_FAILED";
  const detail = record?.errors?.find(
    (item) => typeof item.message === "string",
  )?.message;
  const reason =
    typeof record?.reason === "string" &&
    Object.hasOwn(LOCAL_AI_UNAVAILABLE_REASONS, record.reason)
      ? LOCAL_AI_UNAVAILABLE_REASONS[record.reason]
      : undefined;
  const base =
    typeof record?.message === "string"
      ? typeof detail === "string" && detail !== record.message
        ? `${record.message} ${detail}`
        : record.message
      : lost;
  const message = reason && !base.includes(reason) ? `${base} ${reason}` : base;
  const status = result.response.status;
  const refused = status >= 400 && !outcomeUnknown(status);
  throw new IntakeError(code, message, refused, status);
}

export async function call<T>(send: () => Promise<Result<T>>): Promise<T> {
  let result: Result<T>;
  try {
    result = await send();
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError")
      throw error;
    throw new IntakeError("INTAKE_CONNECTION_LOST", lost);
  }
  return received(result);
}

/** One application of the run, for the intake: whether it is pinned to the run's
 * rubric and its AI jobs, without reading the whole board. Null when it is not in
 * the run or the staff member may not read it now (a row missing from the board). */
export async function getItemState(
  session: MemorySessionState,
  runId: string,
  applicationId: string,
  signal: AbortSignal,
): Promise<ScreeningItemJobs | null> {
  const result = await call(() =>
    session
      .client()
      .GET("/staff/v1/screening-runs/{run_id}/items/{application_id}", {
        params: { path: { run_id: runId, application_id: applicationId } },
        signal,
      }),
  );
  return result.item;
}

/** Queue the AI for an application of the run, on the run's rubric. */
export async function runAi(
  session: MemorySessionState,
  runId: string,
  applicationId: string,
  key: string,
  signal?: AbortSignal,
): Promise<void> {
  await call(() =>
    session
      .client()
      .POST(
        "/staff/v1/screening-runs/{run_id}/items/{application_id}/ai-assessments",
        {
          params: {
            path: { run_id: runId, application_id: applicationId },
            header: { "Idempotency-Key": key },
          },
          signal: signal ?? null,
        },
      ),
  );
}
