import type { components } from "./generated/staff";
import type { MemorySessionState } from "./session";

export type AssessmentContext = components["schemas"]["AssessmentContext"];
export type AssessmentRecord = components["schemas"]["AssessmentRecord"];
export type AssessmentWrite = components["schemas"]["AssessmentWrite"];
export type AssessmentResult = components["schemas"]["AssessmentResult"];
export type AssessmentCriterion = components["schemas"]["CriterionView"];
export type RatingInput = components["schemas"]["RatingInput"];
export type RatingRecord = components["schemas"]["RatingRecord"];
export type AiState = AssessmentContext["ai"];
export type AiJob = components["schemas"]["AiJob"];
export type AiJobState = AiJob["state"];
export type AiProposal = components["schemas"]["AiProposal"];
export type AiProposalSource = components["schemas"]["AiProposalSource"];
export type AiSourceState = AiProposalSource["state"];
export type AiCriterionProposal = components["schemas"]["AiCriterionProposal"];
export type AiCriterionStatus = AiCriterionProposal["status"];
export type AiCriterionReason = AiCriterionProposal["reason"];
export type AiQuote = components["schemas"]["AiQuote"];
export type AiQuoteKind = AiQuote["kind"];
export type AiAssessmentLatest = components["schemas"]["AiAssessmentLatest"];
export type AiError = components["schemas"]["AiError"];

/** A refusal the server explained, or a lost response (status 0). */
export class AssessmentRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string,
    readonly reason: string | null = null,
    readonly field: string | null = null,
  ) {
    super(code);
  }
}

function failure(status: number, error: unknown): AssessmentRequestError {
  const record = error as
    | { code?: unknown; message?: unknown; reason?: unknown; field?: unknown }
    | undefined;
  return new AssessmentRequestError(
    status,
    typeof record?.code === "string"
      ? record.code
      : "ASSESSMENT_REQUEST_FAILED",
    typeof record?.message === "string"
      ? record.message
      : "Chưa nhận được kết quả. Kiểm tra kết nối rồi thử lại.",
    typeof record?.reason === "string" ? record.reason : null,
    typeof record?.field === "string" ? record.field : null,
  );
}

export class AssessmentRepository {
  constructor(private readonly session: MemorySessionState) {}

  async context(
    applicationId: string,
    signal?: AbortSignal,
  ): Promise<AssessmentContext> {
    const result = await this.session
      .client()
      .GET("/staff/v1/applications/{application_id}/assessments", {
        params: { path: { application_id: applicationId } },
        signal: signal ?? null,
      });
    if (!result.response.ok || !result.data)
      throw failure(result.response.status, result.error);
    return result.data;
  }

  /** The same key must be reused when retrying a request whose outcome is unknown. */
  async write(
    applicationId: string,
    key: string,
    body: AssessmentWrite,
  ): Promise<AssessmentResult> {
    let result;
    try {
      result = await this.session
        .client()
        .POST("/staff/v1/applications/{application_id}/assessments", {
          params: {
            path: { application_id: applicationId },
            header: { "Idempotency-Key": key },
          },
          body,
        });
    } catch {
      throw new AssessmentRequestError(
        0,
        "ASSESSMENT_CONNECTION_LOST",
        "Chưa nhận được kết quả. Bấm lưu lại để gửi lại cùng thao tác.",
      );
    }
    if (!result.response.ok || !result.data)
      throw failure(result.response.status, result.error);
    return result.data;
  }

  /** Request a local AI proposal. Reuse the same key when retrying an unknown outcome. */
  async requestAi(
    applicationId: string,
    key: string = crypto.randomUUID(),
    signal?: AbortSignal,
  ): Promise<AiJob> {
    let result;
    try {
      result = await this.session
        .client()
        .POST("/staff/v1/applications/{application_id}/ai-assessments", {
          params: {
            path: { application_id: applicationId },
            header: { "Idempotency-Key": key },
          },
          signal: signal ?? null,
        });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new AssessmentRequestError(
        0,
        "ASSESSMENT_CONNECTION_LOST",
        "Chưa nhận được kết quả. Kiểm tra kết nối rồi thử lại cùng thao tác.",
      );
    }
    if (!result.response.ok || !result.data)
      throw failure(result.response.status, result.error);
    return result.data;
  }

  /** Fetch the newest AI assessment job and proposal for an application. */
  async latestAi(
    applicationId: string,
    signal?: AbortSignal,
  ): Promise<AiAssessmentLatest> {
    const result = await this.session
      .client()
      .GET("/staff/v1/applications/{application_id}/ai-assessments/latest", {
        params: { path: { application_id: applicationId } },
        signal: signal ?? null,
      });
    if (!result.response.ok || !result.data)
      throw failure(result.response.status, result.error);
    return result.data;
  }
}
