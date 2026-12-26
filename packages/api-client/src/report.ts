import type { components } from "./generated/staff";
import { LARGE_OPERATION_TIMEOUT_MS } from "./company";
import type { MemorySessionState } from "./session";

export type ReportSummary = components["schemas"]["ReportSummary"];
export type ReportRow = components["schemas"]["ReportRow"];
export type ReportPage = components["schemas"]["ReportPage"];
export type ReportCursor = components["schemas"]["ReportCursor"];
export type ReportSort = ReportPage["sort"];
export type ReportAssessment = components["schemas"]["ReportAssessment"];
export type RubricHealthReport = components["schemas"]["RubricHealthReport"];
export type CriterionHealthRow = components["schemas"]["CriterionHealthRow"];
export type RubricHealthFlag = CriterionHealthRow["flags"][number];
export type RubricSampleStatus = RubricHealthReport["sample_status"];

/** Company and/or position the report covers; null means every one the session may read. */
export type ReportScope = {
  companyId: string | null;
  positionId: string | null;
};

/** The cursor just before the first row without a total. */
export const BEFORE_ROWS_WITHOUT_TOTAL: ReportCursor = {
  id: "00000000-0000-0000-0000-000000000000",
  total: null,
};

/** A refusal the server explained, or a lost response (status 0). */
export class ReportRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string,
  ) {
    super(code);
  }
}

const LOST = "Chưa đọc được báo cáo. Kiểm tra kết nối rồi thử lại.";

function failure(status: number, error: unknown): ReportRequestError {
  const record = error as { code?: unknown; message?: unknown } | undefined;
  return new ReportRequestError(
    status,
    typeof record?.code === "string" ? record.code : "REPORT_REQUEST_FAILED",
    typeof record?.message === "string" ? record.message : LOST,
  );
}

function scopeQuery(scope: ReportScope) {
  return {
    ...(scope.companyId ? { company_id: scope.companyId } : {}),
    ...(scope.positionId ? { position_id: scope.positionId } : {}),
  };
}

/** The file name the server chose, or a dated fallback. */
function attachmentName(header: string | null): string {
  const match = header ? /filename="([^"]+)"/u.exec(header) : null;
  return match?.[1] ?? "bao-cao-ho-so.csv";
}

export class ReportRepository {
  constructor(private readonly session: MemorySessionState) {}

  async summary(
    scope: ReportScope,
    signal?: AbortSignal,
  ): Promise<ReportSummary> {
    let result;
    try {
      result = await this.session.client().GET("/staff/v1/reports/summary", {
        params: { query: scopeQuery(scope) },
        signal: signal ?? null,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ReportRequestError(0, "REPORT_CONNECTION_LOST", LOST);
    }
    if (!result.response.ok || !result.data)
      throw failure(result.response.status, result.error);
    return result.data;
  }

  /** One keyset page, sorted by the confirmed total; rows without a total come last. */
  async page(
    scope: ReportScope,
    options: Readonly<{
      sort?: ReportSort;
      after?: ReportCursor | null;
      limit?: number;
      signal?: AbortSignal;
    }> = {},
  ): Promise<ReportPage> {
    const { sort = "total_desc", after = null, limit, signal } = options;
    let result;
    try {
      result = await this.session
        .client()
        .GET("/staff/v1/reports/applications", {
          params: {
            query: {
              ...scopeQuery(scope),
              sort,
              ...(after ? { after_id: after.id } : {}),
              ...(after?.total ? { after_total: after.total } : {}),
              ...(limit ? { limit } : {}),
            },
          },
          signal: signal ?? null,
        });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ReportRequestError(0, "REPORT_CONNECTION_LOST", LOST);
    }
    if (!result.response.ok || !result.data)
      throw failure(result.response.status, result.error);
    return result.data;
  }

  /** Every row of the selection, page by page, in the server's order. */
  async rows(
    scope: ReportScope,
    options: Readonly<{ sort?: ReportSort; signal?: AbortSignal }> = {},
  ): Promise<ReportRow[]> {
    const items: ReportRow[] = [];
    let after: ReportCursor | null = null;
    for (;;) {
      const page: ReportPage = await this.page(scope, { ...options, after });
      items.push(...page.items);
      after = page.next_after ?? null;
      if (!after) return items;
    }
  }

  /** The CSV export as the server built it (UTF-8 with BOM), with its file name. */
  async csv(
    scope: ReportScope,
    sort: ReportSort = "total_desc",
    signal?: AbortSignal,
  ): Promise<{ blob: Blob; fileName: string }> {
    let result;
    try {
      result = await this.session
        .client({ timeoutMs: LARGE_OPERATION_TIMEOUT_MS })
        .GET("/staff/v1/reports/applications.csv", {
          params: { query: { ...scopeQuery(scope), sort } },
          parseAs: "blob",
          signal: signal ?? null,
        });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ReportRequestError(0, "REPORT_CONNECTION_LOST", LOST);
    }
    if (!result.response.ok || !result.data)
      throw failure(result.response.status, result.error);
    return {
      blob: result.data,
      fileName: attachmentName(
        result.response.headers.get("Content-Disposition"),
      ),
    };
  }

  /** Read-only per-criterion raw counts and descriptive observations for one rubric version. */
  async rubricHealth(
    rubricDefinitionId: string,
    signal?: AbortSignal,
  ): Promise<RubricHealthReport> {
    let result;
    try {
      result = await this.session
        .client()
        .GET("/staff/v1/reports/rubric-health", {
          params: { query: { rubric_definition_id: rubricDefinitionId } },
          signal: signal ?? null,
        });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ReportRequestError(0, "REPORT_CONNECTION_LOST", LOST);
    }
    if (!result.response.ok || !result.data)
      throw failure(result.response.status, result.error);
    return result.data;
  }
}
