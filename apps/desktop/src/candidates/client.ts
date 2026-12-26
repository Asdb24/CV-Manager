import type { components } from "../../../../packages/api-client/src/generated/staff";

// These aliases follow Worker A's actual DTO source. Main owns schema generation
// and the real authenticated adapter; this UI does not define a wire substitute.
export type Candidate = components["schemas"]["CandidateRecord"];
export type CandidateCreate = components["schemas"]["CandidateCreate"];
export type CandidateEdit = components["schemas"]["CandidateEdit"];
export type CandidateGuard = components["schemas"]["CandidateGuard"];
export type CandidateConsentRenew =
  components["schemas"]["CandidateConsentRenew"];
export type CandidateMetadata = components["schemas"]["CandidateMetadata"];
export type CandidatePage = components["schemas"]["CandidatePage"];
export type CandidateResult = components["schemas"]["CandidateResult"];
export type CandidateRestoreResult =
  components["schemas"]["CandidateRestoreResult"];
export type CandidateMutationResult = CandidateResult | CandidateRestoreResult;

export function hasRestoreSummary(
  value: CandidateMutationResult,
): value is CandidateRestoreResult {
  return "restore" in value;
}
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
    after: string | null,
    signal: AbortSignal,
  ): Promise<CandidateMetadata>;
  list(
    query: string,
    archived: boolean,
    after: string | null,
    signal: AbortSignal,
    limit?: number,
  ): Promise<CandidatePage>;
  get(id: string, signal: AbortSignal): Promise<Candidate>;
  history(
    id: string,
    after: number | null,
    signal: AbortSignal,
  ): Promise<CandidateHistory>;
  duplicates(id: string, signal: AbortSignal): Promise<CandidateDuplicates>;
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
  ): Promise<CandidateRestoreResult>;
  withdraw(
    id: string,
    body: CandidateGuard,
    key: string,
    signal: AbortSignal,
  ): Promise<CandidateResult>;
  renew(
    id: string,
    body: CandidateConsentRenew,
    key: string,
    signal: AbortSignal,
  ): Promise<CandidateResult>;
}

export async function readCandidateView(
  client: CandidateClient,
  selectedId: string | null,
  query: { text: string; archived: boolean; after: string | null },
  signal: AbortSignal,
) {
  const [meta, list, person] = await Promise.all([
    client.metadata(null, signal),
    selectedId === null
      ? client.list(query.text, query.archived, query.after, signal)
      : null,
    selectedId !== null ? client.get(selectedId, signal) : null,
  ]);
  const [events, matches] =
    person?.consent_status === "active"
      ? await Promise.all([
          client.history(person.id, null, signal),
          client.duplicates(person.id, signal),
        ])
      : [null, null];
  return { meta, list, person, events, matches };
}
