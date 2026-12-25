import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";
import {
  CandidateRequestError,
  type Candidate,
  type CandidateClient,
  type CandidateFailure,
  type CandidateResult,
  type CandidateRestoreResult,
} from "./candidates/client";

type Wire = ReturnType<MemorySessionState["client"]>;
type WireResult<T> = {
  data?: T;
  error?: {
    code: string;
    message: string;
    field?: CandidateFailure["field"];
    action?: CandidateFailure["action"];
    errors?: CandidateFailure["errors"];
  };
  response: Response;
};

export function checkedCandidate(value: Omit<Candidate, "score">): Candidate {
  // The locked client's Readable mapped type omits pure-null properties. Check
  // the actual response field before restoring that generated DTO type.
  if (!("score" in value) || value.score !== null)
    throw new CandidateRequestError(502, {
      code: "CANDIDATE_RESPONSE_INVALID",
      message:
        "Dữ liệu điểm chưa đúng hợp đồng. Đọc lại sau khi kiểm tra dịch vụ.",
      field: null,
      action: null,
      errors: [],
    });
  return { ...value, score: value.score };
}

function checkedResult(
  value: Omit<CandidateResult, "candidate"> & {
    candidate: Omit<Candidate, "score">;
  },
): CandidateResult {
  return { ...value, candidate: checkedCandidate(value.candidate) };
}

function checkedRestoreResult(
  value: Omit<CandidateRestoreResult, "candidate"> & {
    candidate: Omit<Candidate, "score">;
  },
): CandidateRestoreResult {
  const summary: unknown = value.restore;
  if (
    !summary ||
    typeof summary !== "object" ||
    !("history_retained" in summary) ||
    summary.history_retained !== true
  )
    throw new CandidateRequestError(502, {
      code: "CANDIDATE_RESTORE_RESPONSE_INVALID",
      message:
        "Chưa đọc được kết quả khôi phục. Thử lại để xác nhận lần gửi trước.",
      field: null,
      action: "retry_same_command",
      errors: [],
    });
  return { ...value, candidate: checkedCandidate(value.candidate) };
}

/** Bind every request to one session generation, including delayed commands. */
export function candidateAdapter(
  session: MemorySessionState | undefined,
): CandidateClient {
  const ticket = session?.ticket();
  const authority = session ? staffAuthorityKey(session) : null;
  async function execute<T>(
    send: (wire: Wire) => Promise<WireResult<T>>,
  ): Promise<T> {
    if (
      !session ||
      !ticket ||
      !session.isCurrent(ticket) ||
      !authority ||
      authority !== staffAuthorityKey(session)
    )
      throw new DOMException("SESSION_CHANGED", "AbortError");
    if (!session.identity())
      throw new CandidateRequestError(401, {
        code: "AUTH_DENIED",
        message: "Phiên đã hết hiệu lực. Đăng nhập lại để tiếp tục.",
        field: null,
        action: null,
        errors: [],
      });
    const result = await send(session.client());
    if (!session.isCurrent(ticket) || authority !== staffAuthorityKey(session))
      throw new DOMException("SESSION_CHANGED", "AbortError");
    if (result.response.ok && result.data !== undefined) return result.data;
    throw new CandidateRequestError(result.response.status, {
      code: result.error?.code ?? "CANDIDATE_RESPONSE_INVALID",
      message:
        result.error?.message ??
        "Chưa xác nhận kết quả. Kiểm tra kết nối và thử lại.",
      field: result.error?.field ?? null,
      action: result.error?.action ?? null,
      errors: result.error?.errors ?? [],
    });
  }
  return {
    metadata: (after, signal) =>
      execute((wire) =>
        wire.GET("/staff/v1/candidates/metadata", {
          signal,
          params: {
            query: {
              ...(after === null ? {} : { after }),
            },
          },
        }),
      ),
    list: async (query, archived, after, signal, limit) => {
      const read = () =>
        execute((wire) =>
          wire.GET("/staff/v1/candidates", {
            signal,
            params: {
              query: {
                ...(query ? { q: query } : {}),
                include_archived: archived,
                ...(after === null ? {} : { after }),
                ...(limit === undefined ? {} : { limit }),
              },
            },
          }),
        ).then((page) => ({
          ...page,
          items: page.items.map(checkedCandidate),
        }));
      try {
        return await read();
      } catch (error) {
        // Consent can expire between a page read and its final authorization.
        // The session transport must first verify that this same session is
        // still active; one fresh GET then obtains a redacted server snapshot.
        if (
          error instanceof CandidateRequestError &&
          error.status === 403 &&
          error.record.code === "CANDIDATE_ACCESS_DENIED" &&
          !signal.aborted &&
          session?.identity() &&
          ticket &&
          session.isCurrent(ticket)
        )
          return read();
        throw error;
      }
    },
    get: (id, signal) =>
      execute((wire) =>
        wire.GET("/staff/v1/candidates/{candidate_id}", {
          signal,
          params: {
            path: { candidate_id: id },
          },
        }),
      ).then(checkedCandidate),
    history: (id, after, signal) =>
      execute((wire) =>
        wire.GET("/staff/v1/candidates/{candidate_id}/history", {
          signal,
          params: {
            path: { candidate_id: id },
            query: {
              ...(after === null ? {} : { after_revision: after }),
            },
          },
        }),
      ).then((page) => ({
        ...page,
        items: page.items.map((item) => ({
          ...item,
          record: checkedCandidate(item.record),
        })),
      })),
    duplicates: (id, signal) =>
      execute((wire) =>
        wire.GET("/staff/v1/candidates/{candidate_id}/duplicates", {
          signal,
          params: {
            path: { candidate_id: id },
          },
        }),
      ),
    create: (body, key, signal) =>
      execute((wire) =>
        wire.POST("/staff/v1/candidates", {
          body,
          signal,
          params: { header: { "Idempotency-Key": key } },
        }),
      ).then(checkedResult),
    edit: (id, body, key, signal) =>
      execute((wire) =>
        wire.POST("/staff/v1/candidates/{candidate_id}", {
          body,
          signal,
          params: {
            path: { candidate_id: id },
            header: { "Idempotency-Key": key },
          },
        }),
      ).then(checkedResult),
    archive: (id, body, key, signal) =>
      execute((wire) =>
        wire.POST("/staff/v1/candidates/{candidate_id}/archive", {
          body,
          signal,
          params: {
            path: { candidate_id: id },
            header: { "Idempotency-Key": key },
          },
        }),
      ).then(checkedResult),
    restore: (id, body, key, signal) =>
      execute((wire) =>
        wire.POST("/staff/v1/candidates/{candidate_id}/restore", {
          body,
          signal,
          params: {
            path: { candidate_id: id },
            header: { "Idempotency-Key": key },
          },
        }),
      ).then(checkedRestoreResult),
    withdraw: (id, body, key, signal) =>
      execute((wire) =>
        wire.POST("/staff/v1/candidates/{candidate_id}/withdraw", {
          body,
          signal,
          params: {
            path: { candidate_id: id },
            header: { "Idempotency-Key": key },
          },
        }),
      ).then(checkedResult),
    renew: (id, body, key, signal) =>
      execute((wire) =>
        wire.POST("/staff/v1/candidates/{candidate_id}/consent-renewal", {
          body,
          signal,
          params: {
            path: { candidate_id: id },
            header: { "Idempotency-Key": key },
          },
        }),
      ).then(checkedResult),
  };
}
