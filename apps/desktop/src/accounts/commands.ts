import type { components } from "../../../../packages/api-client/src/generated/staff";
import type { MemorySessionState, SessionTicket } from "@cv/api-client/session";

export type StaffAccess = components["schemas"]["StaffAccess"];
export type StaffRecord = components["schemas"]["StaffRecord"];
export type StaffCreate = components["schemas"]["StaffCreate"];
export type StaffUpdate = components["schemas"]["StaffUpdate"];
export type StaffRole = StaffRecord["role"];
export type Editor =
  | { kind: "create"; login: string; role: StaffRole | "" }
  | { kind: "edit"; base: StaffRecord; role: StaffRole | ""; active: boolean };
export type Outcome =
  | { kind: "committed"; record: StaffRecord }
  | { kind: "rejected"; status: number; code: string | null }
  | { kind: "uncertain" };
type Request =
  | { kind: "create"; body: StaffCreate }
  | { kind: "edit"; id: string; body: StaffUpdate };
export type PendingAccount = {
  key: string;
  target: string;
  scope: string;
  ticket: SessionTicket;
  editor: Editor;
  request: Request | null;
  active: boolean;
  outcome: Outcome | null;
};

/** No token, password or selected-purpose value is part of a cache key. */
export function authorityScope(session: MemorySessionState): string | null {
  const identity = session.identity();
  return identity
    ? JSON.stringify([
        session.context.realmKey,
        session.context.mode,
        session.context.origin,
        session.context.instanceId,
        session.ticket().generation,
        identity.tenant_id,
        identity.user_id,
        identity.session_id,
        identity.role,
      ])
    : null;
}

function safeCode(error: unknown): string | null {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[A-Z][A-Z0-9_]*$/u.test(error.code)
    ? error.code
    : null;
}

/** One unresolved staff operation, including across dialog close/remount.
 * The exact record/create target remains bound to its original authority.
 * Passwords only survive here while a create outcome is still uncertain. */
export class AccountCommands {
  command: PendingAccount | null = null;
  #version = 0;
  #listeners = new Set<() => void>();
  constructor(readonly session: MemorySessionState) {
    session.subscribe(() => {
      if (this.command && this.command.scope !== authorityScope(session))
        this.purge();
    });
  }
  version = (): number => this.#version;
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  #notify(): void {
    this.#version += 1;
    this.#listeners.forEach((listener) => {
      listener();
    });
  }
  #current(command: PendingAccount): boolean {
    return (
      this.command === command &&
      this.session.isCurrent(command.ticket) &&
      command.scope === authorityScope(this.session)
    );
  }
  begin(editor: Editor, password: string): PendingAccount | null {
    const scope = authorityScope(this.session);
    if (!scope || this.command || editor.role === "") return null;
    const key = crypto.randomUUID();
    const request: Request =
      editor.kind === "create"
        ? {
            kind: "create",
            body: { login_name: editor.login, role: editor.role, password },
          }
        : {
            kind: "edit",
            id: editor.base.user_id,
            body: {
              expected_revision: editor.base.revision,
              role: editor.role,
              active: editor.active,
            },
          };
    const command: PendingAccount = {
      key,
      target:
        editor.kind === "create"
          ? `staff-create/${key}`
          : `staff/${editor.base.user_id}`,
      scope,
      ticket: this.session.ticket(),
      editor: structuredClone(editor),
      request: structuredClone(request),
      active: false,
      outcome: null,
    };
    this.command = command;
    this.#notify();
    return command;
  }
  async send(command: PendingAccount): Promise<void> {
    if (!this.#current(command) || command.active || !command.request) return;
    const request = command.request;
    command.active = true;
    command.outcome = null;
    this.#notify();
    try {
      const client = this.session.client();
      const result =
        request.kind === "create"
          ? await client.POST("/staff/v1/users", {
              body: request.body,
              params: { header: { "Idempotency-Key": command.key } },
            })
          : await client.POST("/staff/v1/users/{user_id}", {
              body: request.body,
              params: {
                path: { user_id: request.id },
                header: { "Idempotency-Key": command.key },
              },
            });
      if (!this.#current(command)) return;
      if (result.response.ok && result.data) {
        command.outcome = { kind: "committed", record: result.data };
        command.request = null;
      } else if (
        result.response.status >= 400 &&
        result.response.status < 500
      ) {
        command.outcome = {
          kind: "rejected",
          status: result.response.status,
          code: safeCode(result.error),
        };
        command.request = null;
      } else command.outcome = { kind: "uncertain" };
    } catch {
      if (this.#current(command)) command.outcome = { kind: "uncertain" };
    } finally {
      if (this.#current(command)) {
        command.active = false;
        this.#notify();
      }
    }
  }
  acknowledge(command: PendingAccount): void {
    if (
      !this.#current(command) ||
      !command.outcome ||
      command.outcome.kind === "uncertain"
    )
      return;
    command.request = null;
    this.command = null;
    this.#notify();
  }
  purge(): void {
    if (this.command) this.command.request = null;
    this.command = null;
    this.#notify();
  }
}

const stores = new WeakMap<MemorySessionState, AccountCommands>();
export function accountCommands(session: MemorySessionState): AccountCommands {
  let store = stores.get(session);
  if (!store) {
    store = new AccountCommands(session);
    stores.set(session, store);
  }
  return store;
}
