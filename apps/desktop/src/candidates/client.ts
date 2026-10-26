import type { components } from "../../../../packages/api-client/src/generated/staff";

// These aliases follow Worker A's actual DTO source. Main owns schema generation
// and the real authenticated adapter; this UI does not define a wire substitute.
export type Candidate = components["schemas"]["CandidateRecord"];
export type CandidateCreate = components["schemas"]["CandidateCreate"];
export type CandidateEdit = components["schemas"]["CandidateEdit"];
export type CandidateGuard = components["schemas"]["CandidateGuard"];
export type CandidateMetadata = components["schemas"]["CandidateMetadata"];
export type CandidatePage = components["schemas"]["CandidatePage"];
export type CandidateResult = components["schemas"]["CandidateResult"];
export type CandidateHistory = components["schemas"]["CandidateHistoryPage"];
export type CandidateDuplicates = components["schemas"]["CandidateDuplicates"];
export type CandidateFailure = components["schemas"]["CandidateErrorRecord"];
export type CandidateConstraints =
  components["schemas"]["CandidateConstraints"];
export type CandidatePolicy = components["schemas"]["CandidatePolicyChoice"];

export class CandidateRequestError extends Error {
  constructor(
    readonly status: number,
    readonly record: CandidateFailure,
  ) {
    super(record.code);
  }
}

export function candidateFailure(error: unknown): CandidateRequestError {
  return error instanceof CandidateRequestError
    ? error
    : new CandidateRequestError(0, {
        code: "CANDIDATE_CONNECTION_LOST",
        message:
          "Chưa nhận được kết quả từ dịch vụ. Kiểm tra kết nối rồi thử lại cùng thao tác.",
        field: null,
        action: "retry_same_command",
        errors: [],
      });
}

/** Main supplies the actual generated staff-client implementation. */
export interface CandidateClient {
  metadata(
    purpose: string | null,
    after: string | null,
    signal: AbortSignal,
  ): Promise<CandidateMetadata>;
  list(
    purpose: string,
    query: string,
    archived: boolean,
    after: string | null,
    signal: AbortSignal,
  ): Promise<CandidatePage>;
  get(purpose: string, id: string, signal: AbortSignal): Promise<Candidate>;
  history(
    purpose: string,
    id: string,
    after: number | null,
    signal: AbortSignal,
  ): Promise<CandidateHistory>;
  duplicates(
    purpose: string,
    id: string,
    signal: AbortSignal,
  ): Promise<CandidateDuplicates>;
  create(
    body: CandidateCreate,
    key: string,
    signal: AbortSignal,
  ): Promise<CandidateResult>;
  edit(
    id: string,
    body: CandidateEdit,
    key: string,
    signal: AbortSignal,
  ): Promise<CandidateResult>;
  archive(
    id: string,
    body: CandidateGuard,
    key: string,
    signal: AbortSignal,
  ): Promise<CandidateResult>;
  restore(
    id: string,
    body: CandidateGuard,
    key: string,
    signal: AbortSignal,
  ): Promise<CandidateResult>;
  withdraw(
    id: string,
    body: CandidateGuard,
    key: string,
    signal: AbortSignal,
  ): Promise<CandidateResult>;
}
