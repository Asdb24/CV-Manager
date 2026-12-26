import createClient from "openapi-fetch";
import type { components, paths } from "./generated/staff";

type LoginResult = components["schemas"]["LoginResult"];
export type SessionIdentity = components["schemas"]["StaffIdentity"];
export type RealmTransport = Readonly<{
  instanceId: string;
  realmKey: string;
  mode: "standalone" | "connected";
  origin: string;
  timeoutMs: number;
}>;
export type SessionTicket = Readonly<{
  generation: number;
  instanceId: string;
}>;

/** Upper bound for one long transfer such as a PDF byte upload. */
export const MAX_TRANSFER_TIMEOUT_MS = 30 * 60_000;

/**
 * Where a live session survives a page reload. Implementations must never throw
 * and may forget at any time; the server is asked before a stored session is used.
 */
export interface SessionPersistence {
  read(): string | null;
  write(value: string): void;
  remove(): void;
}

/** Session state in memory, optionally kept across reloads by `persistence`. */
export class MemorySessionState {
  readonly context: RealmTransport;
  readonly #persistence: SessionPersistence | undefined;
  #generation = 0;
  #value: LoginResult | undefined;
  #abort = new AbortController();
  #listeners = new Set<() => void>();
  #expiryQueued = false;
  #forbiddenCheck:
    | { ticket: SessionTicket; value: LoginResult; completion: Promise<void> }
    | undefined;

  constructor(context: RealmTransport, persistence?: SessionPersistence) {
    const parsed = new URL(context.origin);
    const loopback = ["127.0.0.1", "[::1]"].includes(parsed.hostname);
    if (
      parsed.origin !== context.origin ||
      parsed.username ||
      parsed.password ||
      !context.instanceId ||
      !context.realmKey ||
      !Number.isInteger(context.timeoutMs) ||
      context.timeoutMs <= 0 ||
      context.timeoutMs > 120_000 ||
      (context.mode === "connected" && parsed.protocol !== "https:") ||
      (context.mode === "standalone" &&
        (!loopback || parsed.protocol !== "http:"))
    ) {
      throw new Error("SESSION_TRANSPORT_INVALID");
    }
    this.context = Object.freeze({ ...context });
    this.#persistence = persistence;
  }

  /**
   * Resume a session stored before a reload. It is used only when the server
   * confirms the same session is still alive; anything else is discarded.
   */
  async restore(): Promise<boolean> {
    const hasSession = () => this.#value !== undefined;
    const stored = this.#persistence?.read();
    if (!stored || hasSession()) return false;
    const ticket = this.ticket();
    let value: LoginResult | undefined;
    try {
      const parsed = JSON.parse(stored) as LoginResult;
      if (
        typeof parsed.token === "string" &&
        parsed.identity.instance_id === this.context.instanceId &&
        Date.parse(parsed.identity.expires_at) > Date.now()
      )
        value = parsed;
    } catch {
      // A damaged entry is the same as none.
    }
    const confirmed = value ? await this.#confirmed(value) : null;
    if (!this.isCurrent(ticket) || hasSession()) return false;
    if (!value || !confirmed?.verified) {
      this.#persistence?.remove();
      return false;
    }
    if (typeof confirmed.passwordChangeRequired === "boolean") {
      value.identity.password_change_required =
        confirmed.passwordChangeRequired;
      value.password_change_required = confirmed.passwordChangeRequired;
    }
    return this.accept(ticket, value);
  }

  ticket(): SessionTicket {
    return Object.freeze({
      generation: this.#generation,
      instanceId: this.context.instanceId,
    });
  }

  isCurrent(ticket: SessionTicket): boolean {
    return (
      ticket.generation === this.#generation &&
      ticket.instanceId === this.context.instanceId
    );
  }

  accept(ticket: SessionTicket, result: LoginResult): boolean {
    if (
      !this.isCurrent(ticket) ||
      result.identity.instance_id !== this.context.instanceId
    )
      return false;
    const expires = Date.parse(result.identity.expires_at);
    if (!Number.isFinite(expires) || expires <= Date.now() || !result.token)
      return false;
    this.#value = structuredClone(result);
    this.#persistence?.write(JSON.stringify(result));
    this.#listeners.forEach((listener) => {
      listener();
    });
    return true;
  }

  updateIdentity(ticket: SessionTicket, identity: SessionIdentity): boolean {
    const current = this.#value;
    if (
      !this.isCurrent(ticket) ||
      !current ||
      identity.instance_id !== this.context.instanceId ||
      identity.instance_id !== current.identity.instance_id ||
      identity.tenant_id !== current.identity.tenant_id ||
      identity.user_id !== current.identity.user_id ||
      identity.session_id !== current.identity.session_id
    )
      return false;
    const expires = Date.parse(identity.expires_at);
    if (!Number.isFinite(expires) || expires <= Date.now()) return false;
    const nextIdentity = structuredClone(identity);
    current.identity = nextIdentity;
    current.password_change_required = nextIdentity.password_change_required;
    this.#persistence?.write(JSON.stringify(current));
    this.#listeners.forEach((listener) => {
      listener();
    });
    return true;
  }

  clear(): void {
    this.#value = undefined;
    this.#persistence?.remove();
    this.#generation += 1;
    this.#abort.abort();
    this.#abort = new AbortController();
    this.#listeners.forEach((listener) => {
      listener();
    });
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #isExpired(): boolean {
    if (!this.#value) return false;
    const expires = Date.parse(this.#value.identity.expires_at);
    return !Number.isFinite(expires) || expires <= Date.now();
  }

  #clearIfExpired(): void {
    if (this.#isExpired()) this.clear();
  }

  #scheduleExpiryClear(): void {
    if (this.#expiryQueued) return;
    this.#expiryQueued = true;
    queueMicrotask(() => {
      this.#expiryQueued = false;
      this.#clearIfExpired();
    });
  }

  identity(): SessionIdentity | undefined {
    if (this.#isExpired()) {
      this.#scheduleExpiryClear();
      return undefined;
    }
    return this.#value ? structuredClone(this.#value.identity) : undefined;
  }

  async logout(): Promise<void> {
    const proof = this.#value?.token;
    this.clear();
    if (!proof) return;
    // Independent bounded close request survives cancellation of old protected reads.
    const closing = createClient<paths>({
      baseUrl: this.context.origin,
      headers: { Authorization: `Bearer ${proof}` },
      fetch: (request: Request) =>
        fetch(request, {
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(this.context.timeoutMs),
        }),
    });
    await closing.POST("/auth/v1/logout");
  }

  /** Ask the server whether this exact session is still alive; every failure is a no. */
  async #confirmed(
    value: LoginResult,
  ): Promise<{ verified: boolean; passwordChangeRequired?: boolean }> {
    let verified = false;
    let passwordChangeRequired: boolean | undefined;
    try {
      // A record refusal is not proof of session revocation. Verify through
      // an independent bounded request, never through this client's 403 hook.
      const response = await fetch(`${this.context.origin}/auth/v1/session`, {
        method: "GET",
        headers: { Authorization: `Bearer ${value.token}` },
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.any([
          this.#abort.signal,
          AbortSignal.timeout(this.context.timeoutMs),
        ]),
      });
      if (response.ok) {
        const identity: unknown = await response.json();
        if (typeof identity === "object" && identity !== null) {
          const fields = [
            "instance_id",
            "tenant_id",
            "user_id",
            "session_id",
            "login_name",
            "role",
            "expires_at",
          ] as const;
          const record = identity as Record<string, unknown>;
          const expires = Date.parse(value.identity.expires_at);
          verified =
            fields.every(
              (field) =>
                typeof record[field] === "string" &&
                record[field].length > 0 &&
                record[field] === value.identity[field],
            ) &&
            (record.role === "admin" || record.role === "recruiter") &&
            record.instance_id === this.context.instanceId &&
            (record.password_change_required === undefined ||
              typeof record.password_change_required === "boolean") &&
            Number.isFinite(expires) &&
            expires > Date.now();
          if (
            verified &&
            typeof record.password_change_required === "boolean"
          ) {
            passwordChangeRequired = record.password_change_required;
          }
        }
      }
    } catch {
      // Unavailable, malformed and redirected verification all fail closed.
    }
    return passwordChangeRequired === undefined
      ? { verified }
      : { verified, passwordChangeRequired };
  }

  async #verifyForbidden(
    ticket: SessionTicket,
    value: LoginResult | undefined,
  ): Promise<void> {
    const current = () => this.isCurrent(ticket) && this.#value === value;
    if (!current()) return;
    if (!value) {
      this.clear();
      return;
    }
    const pending = this.#forbiddenCheck;
    if (pending?.value === value && this.isCurrent(pending.ticket)) {
      await pending.completion;
      return;
    }
    const check = {
      ticket,
      value,
      completion: (async () => {
        const identityBefore = value.identity;
        const { verified, passwordChangeRequired } =
          await this.#confirmed(value);
        if (!current()) return;
        const flag = (entry: unknown) => Boolean(entry);
        if (!verified) this.clear();
        else if (
          value.identity === identityBefore &&
          typeof passwordChangeRequired === "boolean" &&
          passwordChangeRequired !==
            flag(identityBefore.password_change_required)
        ) {
          value.identity.password_change_required = passwordChangeRequired;
          value.password_change_required = passwordChangeRequired;
          this.#persistence?.write(JSON.stringify(value));
          this.#listeners.forEach((listener) => {
            listener();
          });
        }
      })(),
    };
    this.#forbiddenCheck = check;
    try {
      await check.completion;
    } finally {
      if (this.#forbiddenCheck === check) this.#forbiddenCheck = undefined;
    }
  }

  /**
   * Protected client. `timeoutMs` lets a long transfer (PDF bytes) use its own
   * bounded deadline instead of the short control-request timeout.
   */
  client(options: Readonly<{ timeoutMs?: number }> = {}) {
    const timeoutMs = options.timeoutMs ?? this.context.timeoutMs;
    if (
      !Number.isInteger(timeoutMs) ||
      timeoutMs <= 0 ||
      timeoutMs > MAX_TRANSFER_TIMEOUT_MS
    )
      throw new Error("SESSION_TIMEOUT_INVALID");
    return createClient<paths>({
      baseUrl: this.context.origin,
      fetch: async (request: Request) => {
        if (new URL(request.url).origin !== this.context.origin)
          throw new Error("REALM_MISMATCH");
        this.#clearIfExpired();
        const ticket = this.ticket();
        const value = this.#value;
        const headers = new Headers(request.headers);
        if (value) headers.set("Authorization", `Bearer ${value.token}`);
        const response = await fetch(request, {
          headers,
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.any([
            request.signal,
            this.#abort.signal,
            AbortSignal.timeout(timeoutMs),
          ]),
        });
        if (!this.isCurrent(ticket)) throw new Error("STALE_SESSION_REPLY");
        if (response.status === 401) this.clear();
        else if (response.status === 403) {
          // Complete the denial under its original transport deadline before
          // verification can abort that generation or outlive that deadline.
          const denied = new Response(await response.arrayBuffer(), {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
          });
          await this.#verifyForbidden(ticket, value);
          return denied;
        }
        return response;
      },
    });
  }
}
