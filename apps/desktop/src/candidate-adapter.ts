import type { MemorySessionState } from "@cv/api-client/session";
import {
  CandidateRequestError,
  type Candidate,
  type CandidateClient,
  type CandidateFailure,
  type CandidateResult,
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

function checkedCandidate(value: Omit<Candidate, "score">): Candidate {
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

/** Bind every request to one session generation, including delayed commands. */
export function candidateAdapter(
  session: MemorySessionState | undefined,
): CandidateClient {
  const ticket = session?.ticket();
  async function execute<T>(
    send: (wire: Wire) => Promise<WireResult<T>>,
  ): Promise<T> {
    if (!session || !ticket || !session.isCurrent(ticket))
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
    if (!session.isCurrent(ticket))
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
    metadata: (purpose, after, signal) =>
      execute((wire) =>
        wire.GET("/staff/v1/candidates/metadata", {
          signal,
          params: {
            query: {
              ...(purpose === null ? {} : { purpose_id: purpose }),
              ...(after === null ? {} : { after }),
            },
          },
        }),
      ),
    list: (purpose, query, archived, after, signal) =>
      execute((wire) =>
        wire.GET("/staff/v1/candidates", {
          signal,
          params: {
            query: {
              purpose_id: purpose,
              ...(query ? { q: query } : {}),
              include_archived: archived,
              ...(after === null ? {} : { after }),
            },
          },
        }),
      ).then((page) => ({ ...page, items: page.items.map(checkedCandidate) })),
    get: (purpose, id, signal) =>
      execute((wire) =>
        wire.GET("/staff/v1/candidates/{candidate_id}", {
          signal,
          params: {
            path: { candidate_id: id },
            query: { purpose_id: purpose },
          },
        }),
      ).then(checkedCandidate),
    history: (purpose, id, after, signal) =>
      execute((wire) =>
        wire.GET("/staff/v1/candidates/{candidate_id}/history", {
          signal,
          params: {
            path: { candidate_id: id },
            query: {
              purpose_id: purpose,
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
    duplicates: (purpose, id, signal) =>
      execute((wire) =>
        wire.GET("/staff/v1/candidates/{candidate_id}/duplicates", {
          signal,
          params: {
            path: { candidate_id: id },
            query: { purpose_id: purpose },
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
      ).then(checkedResult),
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
  };
}
