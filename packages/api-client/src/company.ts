import type { components } from "./generated/staff";
import type { MemorySessionState } from "./session";

export type Company = components["schemas"]["CompanyRecord"];
export type CompanyPage = components["schemas"]["CompanyPage"];
export type CompanyOwner = components["schemas"]["CompanyOwner"];
export type StaffAccess = components["schemas"]["StaffAccess"];
export type CompanyCreate = components["schemas"]["CompanyCreate"];
export type CompanyUpdate = components["schemas"]["CompanyUpdate"];
export type CompanyArchive = components["schemas"]["CompanyArchive"];
export type CompanyCommand = components["schemas"]["CompanyCommandResult"];
export type CompanyRestore = components["schemas"]["CompanyArchive"];
export type CompanyRestoreCommand =
  components["schemas"]["CompanyRestoreResult"];

/** For a request over a whole run or company, whose size has no cap. Longer than the
 * server's own limit (time_limits.py), so the server's answer arrives first. */
export const LARGE_OPERATION_TIMEOUT_MS = 130_000;

export type CompanyDelete = components["schemas"]["CompanyDelete"];
export type CompanyDeleteCommand = components["schemas"]["CompanyDeleteResult"];
export type CompanyDeleteItem = components["schemas"]["CompanyDeleteItem"];
export type CompanyDeleteLeaving =
  components["schemas"]["CompanyDeleteLeaving"];
export type CompanyDeletePreview =
  components["schemas"]["CompanyDeletePreview"];
export type CompanyFailure = components["schemas"]["CompanyErrorRecord"];

/** Central key includes authority as well as realm. No durable company cache. */
export function staffAuthorityKey(session: MemorySessionState): string | null {
  const identity = session.identity();
  if (!identity) return null;
  return JSON.stringify([
    session.context.realmKey,
    session.context.mode,
    session.context.origin,
    session.context.instanceId,
    identity.tenant_id,
    identity.user_id,
    identity.session_id,
    session.ticket().generation,
    identity.role,
  ]);
}

export function staffAccessMatches(
  session: MemorySessionState,
  value: StaffAccess,
): boolean {
  const identity = session.identity();
  const fields = [
    "instance_id",
    "tenant_id",
    "user_id",
    "session_id",
    "role",
    "login_name",
    "expires_at",
  ] as const;
  return (
    !!identity &&
    fields.every((field) => identity[field] === value.identity[field])
  );
}

/** Keeps the HTTP status so callers can tell a dead session from an outage. */
export class StaffAccessUnavailable extends Error {
  readonly status: number;
  constructor(status: number) {
    super("STAFF_ACCESS_UNAVAILABLE");
    this.name = "StaffAccessUnavailable";
    this.status = status;
  }
}

export async function readStaffAccess(
  session: MemorySessionState,
  signal: AbortSignal,
): Promise<StaffAccess> {
  const authority = staffAuthorityKey(session);
  const ticket = session.ticket();
  if (!authority) throw new Error("SESSION_REQUIRED");
  const result = await session.client().GET("/staff/v1/access", { signal });
  if (
    signal.aborted ||
    !session.isCurrent(ticket) ||
    authority !== staffAuthorityKey(session)
  )
    throw new DOMException("AUTHORITY_CHANGED", "AbortError");
  if (!result.response.ok || !result.data)
    throw new StaffAccessUnavailable(result.response.status);
  if (!staffAccessMatches(session, result.data)) {
    session.clear();
    throw new DOMException("AUTHORITY_CHANGED", "AbortError");
  }
  return result.data;
}

export function companyQueryKey(
  session: MemorySessionState,
  operation: string,
  parameters: Readonly<Record<string, string | boolean | null>>,
): string {
  const authority = staffAuthorityKey(session);
  if (!authority) throw new Error("SESSION_REQUIRED");
  return JSON.stringify([
    authority,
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

  async owners(after: string | null, signal: AbortSignal) {
    return this.#unwrap(
      await this.session.client().GET("/staff/v1/company-owners", {
        signal,
        params: { query: after ? { after } : {} },
      }),
    );
  }
  async list(
    q: string,
    archived: boolean,
    after: string | null,
    signal: AbortSignal,
    limit?: number,
  ) {
    return this.#unwrap(
      await this.session.client().GET("/staff/v1/companies", {
        signal,
        params: {
          query: {
            q,
            include_archived: archived,
            ...(after ? { after } : {}),
            ...(limit !== undefined ? { limit } : {}),
          },
        },
      }),
    );
  }
  async get(id: string, signal: AbortSignal) {
    return this.#unwrap(
      await this.session.client().GET("/staff/v1/companies/{company_id}", {
        signal,
        params: { path: { company_id: id } },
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

  async restore(
    id: string,
    body: CompanyRestore,
    key: string,
    signal: AbortSignal,
  ) {
    return this.#unwrap(
      await this.session
        .client()
        .POST("/staff/v1/companies/{company_id}/restore", {
          signal,
          body,
          params: {
            path: { company_id: id },
            header: { "Idempotency-Key": key },
          },
        }),
    );
  }

  async deletePreview(
    ids: readonly string[],
    signal: AbortSignal,
  ): Promise<CompanyDeletePreview> {
    return this.#unwrap(
      await this.session
        .client({ timeoutMs: LARGE_OPERATION_TIMEOUT_MS })
        .POST("/staff/v1/companies/delete-preview", {
          signal,
          body: { company_ids: [...ids] },
        }),
    );
  }

  async delete(
    id: string,
    body: CompanyDelete,
    key: string,
    signal: AbortSignal,
  ) {
    return this.#unwrap(
      await this.session
        .client({ timeoutMs: LARGE_OPERATION_TIMEOUT_MS })
        .POST("/staff/v1/companies/{company_id}/delete", {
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
