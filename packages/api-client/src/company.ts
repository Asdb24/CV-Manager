import type { components } from "./generated/staff";
import type { MemorySessionState } from "./session";

export type Company = components["schemas"]["CompanyRecord"];
export type CompanyPage = components["schemas"]["CompanyPage"];
export type CompanyOwner = components["schemas"]["CompanyOwner"];
export type CompanyPurpose = components["schemas"]["CompanyPurpose"];
export type CompanyCreate = components["schemas"]["CompanyCreate"];
export type CompanyUpdate = components["schemas"]["CompanyUpdate"];
export type CompanyArchive = components["schemas"]["CompanyArchive"];
export type CompanyCommand = components["schemas"]["CompanyCommandResult"];
export type CompanyFailure = components["schemas"]["CompanyErrorRecord"];

/** Central key includes authority as well as realm. No durable company cache. */
export function companyQueryKey(
  session: MemorySessionState,
  purpose: string | null,
  operation: string,
  parameters: Readonly<Record<string, string | boolean | null>>,
): string {
  const identity = session.identity();
  if (!identity) throw new Error("SESSION_REQUIRED");
  return JSON.stringify([
    session.context.realmKey,
    session.context.mode,
    session.context.origin,
    session.context.instanceId,
    identity.tenant_id,
    identity.user_id,
    purpose,
    operation,
    Object.entries(parameters).sort(([a], [b]) => a.localeCompare(b)),
  ]);
}

export class CompanyRequestError extends Error {
  readonly status: number;
  readonly record: CompanyFailure;
  constructor(status: number, record?: CompanyFailure) {
    super(record?.code ?? "CONNECTION_LOST");
    this.status = status;
    this.record = record ?? {
      code: "CONNECTION_LOST",
      message: "Không kết nối được dịch vụ.",
      field: null,
      action: "retry_same_key",
    };
  }
}

export function companyFailure(error: unknown): CompanyRequestError {
  return error instanceof CompanyRequestError
    ? error
    : new CompanyRequestError(0);
}

/** Cancels replaced keys and prevents stale/cancelled mutation success at the caller. */
export class CompanyRequestScope {
  #active = new Map<string, AbortController>();
  #generation = 0;

  clear(): void {
    this.#generation += 1;
    for (const controller of this.#active.values()) controller.abort();
    this.#active.clear();
  }

  async run<T>(
    key: string,
    action: (signal: AbortSignal) => Promise<T>,
  ): Promise<T | undefined> {
    this.#active.get(key)?.abort();
    const controller = new AbortController();
    const generation = this.#generation;
    this.#active.set(key, controller);
    try {
      const result = await action(controller.signal);
      if (controller.signal.aborted || generation !== this.#generation)
        return undefined;
      return result;
    } catch (error) {
      if (controller.signal.aborted || generation !== this.#generation)
        return undefined;
      throw error;
    } finally {
      if (this.#active.get(key) === controller) this.#active.delete(key);
    }
  }
}

export class CompanyRepository {
  readonly session: MemorySessionState;
  constructor(session: MemorySessionState) {
    this.session = session;
  }
  #unwrap<T>(result: {
    data?: T;
    error?: CompanyFailure;
    response: Response;
  }): T {
    if (!result.data || !result.response.ok)
      throw new CompanyRequestError(result.response.status, result.error);
    return result.data;
  }

  async purposes(after: string | null, signal: AbortSignal) {
    return this.#unwrap(
      await this.session.client().GET("/staff/v1/company-purposes", {
        signal,
        params: { query: after ? { after } : {} },
      }),
    );
  }
  async owners(purpose: string, after: string | null, signal: AbortSignal) {
    return this.#unwrap(
      await this.session.client().GET("/staff/v1/company-owners", {
        signal,
        params: { query: { purpose_id: purpose, ...(after ? { after } : {}) } },
      }),
    );
  }
  async list(
    purpose: string,
    q: string,
    archived: boolean,
    after: string | null,
    signal: AbortSignal,
  ) {
    return this.#unwrap(
      await this.session.client().GET("/staff/v1/companies", {
        signal,
        params: {
          query: {
            purpose_id: purpose,
            q,
            include_archived: archived,
            ...(after ? { after } : {}),
          },
        },
      }),
    );
  }
  async get(purpose: string, id: string, signal: AbortSignal) {
    return this.#unwrap(
      await this.session.client().GET("/staff/v1/companies/{company_id}", {
        signal,
        params: { path: { company_id: id }, query: { purpose_id: purpose } },
      }),
    );
  }
  async create(body: CompanyCreate, key: string, signal: AbortSignal) {
    return this.#unwrap(
      await this.session.client().POST("/staff/v1/companies", {
        signal,
        body,
        params: { header: { "Idempotency-Key": key } },
      }),
    );
  }
  async update(
    id: string,
    body: CompanyUpdate,
    key: string,
    signal: AbortSignal,
  ) {
    return this.#unwrap(
      await this.session.client().POST("/staff/v1/companies/{company_id}", {
        signal,
        body,
        params: {
          path: { company_id: id },
          header: { "Idempotency-Key": key },
        },
      }),
    );
  }
  async archive(
    id: string,
    body: CompanyArchive,
    key: string,
    signal: AbortSignal,
  ) {
    return this.#unwrap(
      await this.session
        .client()
        .POST("/staff/v1/companies/{company_id}/archive", {
          signal,
          body,
          params: {
            path: { company_id: id },
            header: { "Idempotency-Key": key },
          },
        }),
    );
  }
}
