import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  SUPPORT_DEFAULT_PAGE,
  type StaffRecord,
  type SupportDeletion,
  type SupportMessagePage,
  type SupportMessageSent,
  type SupportReadState,
  type SupportThreadList,
} from "./model";

export class SupportApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(status: number, code: string | null) {
    super(code ?? `HTTP_${String(status)}`);
    this.name = "SupportApiError";
    this.status = status;
    this.code = code;
  }
}

export function extractApiErrorCode(error: unknown): string | null {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[A-Z][A-Z0-9_]*$/u.test(error.code)
  ) {
    return error.code;
  }
  return null;
}

export async function callStaffApi<T>(
  session: MemorySessionState,
  signal: AbortSignal,
  run: (
    client: ReturnType<MemorySessionState["client"]>,
  ) => Promise<{ response: Response; data?: T | undefined; error?: unknown }>,
): Promise<T> {
  const authority = staffAuthorityKey(session);
  const ticket = session.ticket();
  if (!authority) throw new SupportApiError(401, "SESSION_REQUIRED");
  const result = await run(session.client());
  if (
    signal.aborted ||
    !session.isCurrent(ticket) ||
    authority !== staffAuthorityKey(session)
  ) {
    throw new DOMException("AUTHORITY_CHANGED", "AbortError");
  }
  if (!result.response.ok || result.data === undefined) {
    throw new SupportApiError(
      result.response.status,
      extractApiErrorCode(result.error),
    );
  }
  return result.data;
}

export function listSupportThreads(
  session: MemorySessionState,
  signal: AbortSignal,
): Promise<SupportThreadList> {
  return callStaffApi(session, signal, (c) =>
    c.GET("/staff/v1/support/threads", { signal }),
  );
}

export function listSupportMessages(
  session: MemorySessionState,
  staffUserId: string,
  options: { before?: number | null; limit?: number },
  signal: AbortSignal,
): Promise<SupportMessagePage> {
  const query: { before?: number; limit?: number } = {
    limit: options.limit ?? SUPPORT_DEFAULT_PAGE,
  };
  if (typeof options.before === "number") query.before = options.before;
  return callStaffApi(session, signal, (c) =>
    c.GET("/staff/v1/support/threads/{staff_user_id}/messages", {
      params: { path: { staff_user_id: staffUserId }, query },
      signal,
    }),
  );
}

export function sendSupportMessage(
  session: MemorySessionState,
  staffUserId: string,
  body: string,
  idempotencyKey: string,
  signal: AbortSignal,
): Promise<SupportMessageSent> {
  return callStaffApi(session, signal, (c) =>
    c.POST("/staff/v1/support/threads/{staff_user_id}/messages", {
      params: {
        path: { staff_user_id: staffUserId },
        header: { "Idempotency-Key": idempotencyKey },
      },
      body: { body },
      signal,
    }),
  );
}

export function markSupportThreadRead(
  session: MemorySessionState,
  staffUserId: string,
  throughSeq: number,
  signal: AbortSignal,
): Promise<SupportReadState> {
  return callStaffApi(session, signal, (c) =>
    c.POST("/staff/v1/support/threads/{staff_user_id}/read", {
      params: { path: { staff_user_id: staffUserId } },
      body: { through_seq: throughSeq },
      signal,
    }),
  );
}

export function deleteSupportMessage(
  session: MemorySessionState,
  messageId: string,
  idempotencyKey: string,
  signal: AbortSignal,
): Promise<SupportDeletion> {
  return callStaffApi(session, signal, (c) =>
    c.POST("/staff/v1/support/messages/{message_id}/delete", {
      params: {
        path: { message_id: messageId },
        header: { "Idempotency-Key": idempotencyKey },
      },
      signal,
    }),
  );
}

export async function listAllStaffUsers(
  session: MemorySessionState,
  pageSize: number,
  staffLimit: number,
  signal: AbortSignal,
): Promise<StaffRecord[]> {
  const collected: StaffRecord[] = [];
  const seenIds = new Set<string>();
  let after: string | undefined;
  while (collected.length < staffLimit) {
    const queryAfter = after;
    const page = await callStaffApi(session, signal, (c) =>
      c.GET("/staff/v1/users", {
        params: { query: queryAfter ? { after: queryAfter } : {} },
        signal,
      }),
    );
    for (const user of page) {
      if (!seenIds.has(user.user_id)) {
        seenIds.add(user.user_id);
        collected.push(user);
      }
    }
    const tail = page[page.length - 1];
    if (page.length < pageSize || !tail || tail.user_id === after) break;
    after = tail.user_id;
  }
  return collected;
}
