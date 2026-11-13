import type { components } from "./generated/staff";
import { staffAuthorityKey } from "./company";
import { positionRecord } from "./position";
import type { MemorySessionState } from "./session";

export type Application = components["schemas"]["ApplicationRecord"];
export type ApplicationPage = components["schemas"]["ApplicationPage"];
export type ApplicationHistory =
  components["schemas"]["ApplicationHistoryPage"];
export type ApplicationResult = components["schemas"]["ApplicationResult"];
export type ApplicationCreate = components["schemas"]["ApplicationCreate"];
export type ApplicationMove = components["schemas"]["ApplicationMove"];
export type ApplicationStage = Application["stage"];
export type ApplicationFailure =
  components["schemas"]["ApplicationErrorRecord"];
export type ApplicationConstraints =
  components["schemas"]["ApplicationConstraints"];
export type ApplicationHistoryEvent =
  components["schemas"]["ApplicationStageEvent"];

export class ApplicationRequestError extends Error {
  constructor(
    readonly status: number,
    readonly record: ApplicationFailure,
  ) {
    super(record.code);
  }
}

export function applicationFailure(error: unknown): ApplicationRequestError {
  return error instanceof ApplicationRequestError
    ? error
    : new ApplicationRequestError(0, {
        code: "APPLICATION_CONNECTION_LOST",
        message:
          "Chưa nhận được kết quả. Kiểm tra kết nối rồi thử lại cùng thao tác.",
        field: null,
      });
}

/** The transport's mapped type omits null-only fields. Require the actual
 * server member; never fill an absent score with a client default.
 */
export function applicationRecord(
  value: Omit<Application, "score">,
): Application {
  if (!("score" in value) || value.score !== null)
    throw new ApplicationRequestError(502, {
      code: "APPLICATION_RESPONSE_INVALID",
      message:
        "Dữ liệu điểm chưa đúng hợp đồng. Nhờ quản trị viên kiểm tra dịch vụ.",
      field: null,
    });
  return { ...value, score: value.score };
}

function applicationResult(
  value: Omit<ApplicationResult, "application"> & {
    application: Omit<Application, "score">;
  },
): ApplicationResult {
  return { ...value, application: applicationRecord(value.application) };
}

/** Every request and late reply belongs to the same authenticated generation. */
export class ApplicationRepository {
  readonly session: MemorySessionState;
  readonly ticket;
  readonly authority;

  constructor(session: MemorySessionState) {
    this.session = session;
    this.ticket = session.ticket();
    this.authority = staffAuthorityKey(session);
  }

  #assertCurrent(signal: AbortSignal): void {
    if (
      signal.aborted ||
      !this.authority ||
      !this.session.isCurrent(this.ticket) ||
      this.authority !== staffAuthorityKey(this.session)
    )
      throw new DOMException("APPLICATION_SESSION_CHANGED", "AbortError");
  }

  async #request<T>(
    signal: AbortSignal,
    send: () => Promise<{
      data?: T;
      error?: { code: string; message: string; field?: string | null };
      response: Response;
    }>,
  ): Promise<T> {
    this.#assertCurrent(signal);
    const result = await send();
    this.#assertCurrent(signal);
    if (result.response.ok && result.data !== undefined) return result.data;
    throw new ApplicationRequestError(result.response.status, {
      code: result.error?.code ?? "APPLICATION_RESPONSE_INVALID",
      message:
        result.error?.message ??
        "Chưa xác nhận được kết quả. Kiểm tra kết nối và thử lại.",
      field: result.error?.field ?? null,
    });
  }

  async list(
    candidateId: string,
    after: string | null,
    signal: AbortSignal,
  ): Promise<ApplicationPage> {
    const page = await this.#request(signal, () =>
      this.session.client().GET("/staff/v1/applications", {
        signal,
        params: {
          query: {
            candidate_id: candidateId,
            ...(after === null ? {} : { after }),
          },
        },
      }),
    );
    return { ...page, items: page.items.map(applicationRecord) };
  }

  async get(id: string, signal: AbortSignal): Promise<Application> {
    return applicationRecord(
      await this.#request(signal, () =>
        this.session.client().GET("/staff/v1/applications/{application_id}", {
          signal,
          params: { path: { application_id: id } },
        }),
      ),
    );
  }

  history(
    id: string,
    after: number | null,
    signal: AbortSignal,
  ): Promise<ApplicationHistory> {
    return this.#request(signal, () =>
      this.session
        .client()
        .GET("/staff/v1/applications/{application_id}/history", {
          signal,
          params: {
            path: { application_id: id },
            query: after === null ? {} : { after_revision: after },
          },
        }),
    );
  }

  async create(
    body: ApplicationCreate,
    key: string,
    signal: AbortSignal,
  ): Promise<ApplicationResult> {
    return applicationResult(
      await this.#request(signal, () =>
        this.session.client().POST("/staff/v1/applications", {
          signal,
          body,
          params: { header: { "Idempotency-Key": key } },
        }),
      ),
    );
  }

  async move(
    id: string,
    body: ApplicationMove,
    key: string,
    signal: AbortSignal,
  ): Promise<ApplicationResult> {
    return applicationResult(
      await this.#request(signal, () =>
        this.session
          .client()
          .POST("/staff/v1/applications/{application_id}/stage", {
            signal,
            body,
            params: {
              path: { application_id: id },
              header: { "Idempotency-Key": key },
            },
          }),
      ),
    );
  }

  companies(after: string | null, signal: AbortSignal) {
    return this.#request(signal, () =>
      this.session.client().GET("/staff/v1/companies", {
        signal,
        params: {
          query: {
            include_archived: false,
            ...(after === null ? {} : { after }),
          },
        },
      }),
    );
  }

  async positions(
    companyId: string,
    after: string | null,
    signal: AbortSignal,
  ) {
    const page = await this.#request(signal, () =>
      this.session.client().GET("/staff/v1/companies/{company_id}/positions", {
        signal,
        params: {
          path: { company_id: companyId },
          query: {
            include_archived: false,
            ...(after === null ? {} : { after }),
          },
        },
      }),
    );
    return { ...page, items: page.items.map(positionRecord) };
  }
}
