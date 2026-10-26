import type { MemorySessionState, SessionTicket } from "@cv/api-client/session";

function sessionScope(session: MemorySessionState): string | null {
  const identity = session.identity();
  if (!identity) return null;
  return JSON.stringify([
    session.context.realmKey,
    session.context.mode,
    session.context.origin,
    session.context.instanceId,
    session.ticket().generation,
    identity.tenant_id,
    identity.user_id,
    identity.session_id,
    identity.role,
  ]);
}

/** Private memory only. The owning command type is derived from generated DTOs. */
export class CandidateCommandVault<T> {
  #subscribed = new WeakSet<MemorySessionState>();
  #sessions = new WeakMap<
    MemorySessionState,
    {
      scope: string;
      purpose: string;
      command: T | null;
    }
  >();

  #scope(session: MemorySessionState): string | null {
    return sessionScope(session);
  }

  activate(session: MemorySessionState, purpose: string): T | null {
    const scope = this.#scope(session);
    if (!scope || !purpose) {
      this.#sessions.delete(session);
      return null;
    }
    const previous = this.#sessions.get(session);
    if (previous?.scope === scope && previous.purpose === purpose)
      return previous.command;
    this.#sessions.set(session, { scope, purpose, command: null });
    if (!this.#subscribed.has(session)) {
      this.#subscribed.add(session);
      session.subscribe(() => {
        const current = this.#sessions.get(session);
        if (current && current.scope !== this.#scope(session))
          this.#sessions.delete(session);
      });
    }
    return null;
  }

  current(session: MemorySessionState, purpose: string): T | null {
    const current = this.#sessions.get(session);
    return current &&
      current.scope === this.#scope(session) &&
      current.purpose === purpose
      ? current.command
      : null;
  }

  purpose(session: MemorySessionState): string | null {
    const current = this.#sessions.get(session);
    return current && current.scope === this.#scope(session)
      ? current.purpose
      : null;
  }

  begin(session: MemorySessionState, purpose: string, command: T): boolean {
    this.activate(session, purpose);
    const current = this.#sessions.get(session);
    if (!current || current.command !== null) return false;
    current.command = command;
    return true;
  }

  /** An old completion must never remove a newer command, including after logout. */
  complete(session: MemorySessionState, purpose: string, command: T): boolean {
    const current = this.#sessions.get(session);
    if (this.current(session, purpose) !== command || !current) return false;
    current.command = null;
    return true;
  }

  purge(session: MemorySessionState): void {
    this.#sessions.delete(session);
  }
}

/** A read slot suppresses replaced replies even when a transport ignores abort. */
export class CandidateReadSlot {
  #active: AbortController | null = null;
  #generation = 0;

  clear(): void {
    this.#generation += 1;
    this.#active?.abort();
    this.#active = null;
  }

  async run<T>(
    session: MemorySessionState,
    read: (signal: AbortSignal) => Promise<T>,
  ): Promise<T | undefined> {
    this.clear();
    const controller = new AbortController();
    this.#active = controller;
    const generation = this.#generation;
    const ticket: SessionTicket = session.ticket();
    const scope = sessionScope(session);
    if (!scope) return undefined;
    try {
      const result = await read(controller.signal);
      if (
        controller.signal.aborted ||
        generation !== this.#generation ||
        !session.isCurrent(ticket) ||
        scope !== sessionScope(session)
      )
        return undefined;
      return result;
    } catch (error) {
      if (
        controller.signal.aborted ||
        generation !== this.#generation ||
        !session.isCurrent(ticket) ||
        scope !== sessionScope(session)
      )
        return undefined;
      throw error;
    } finally {
      if (this.#active === controller) this.#active = null;
    }
  }
}
