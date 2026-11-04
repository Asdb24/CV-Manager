import type { MemorySessionState, SessionTicket } from "@cv/api-client/session";

export function sessionScope(session: MemorySessionState): string | null {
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
      target: string | null;
      command: T | null;
    }
  >();

  #scope(session: MemorySessionState): string | null {
    return sessionScope(session);
  }

  activate(session: MemorySessionState): T | null {
    const scope = this.#scope(session);
    if (!scope) {
      this.#sessions.delete(session);
      return null;
    }
    const previous = this.#sessions.get(session);
    if (previous?.scope === scope) return previous.command;
    this.#sessions.set(session, { scope, target: null, command: null });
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

  current(session: MemorySessionState): T | null {
    const current = this.#sessions.get(session);
    return current && current.scope === this.#scope(session)
      ? current.command
      : null;
  }

  target(session: MemorySessionState): string | null {
    const current = this.#sessions.get(session);
    return current && current.scope === this.#scope(session)
      ? current.target
      : null;
  }

  begin(session: MemorySessionState, target: string, command: T): boolean {
    if (!target) return false;
    this.activate(session);
    const current = this.#sessions.get(session);
    if (!current || current.command !== null) return false;
    current.target = target;
    current.command = command;
    return true;
  }

  /** An old completion must never remove a newer command, including after logout. */
  complete(session: MemorySessionState, target: string, command: T): boolean {
    const current = this.#sessions.get(session);
    if (
      this.current(session) !== command ||
      !current ||
      current.target !== target
    )
      return false;
    current.command = null;
    current.target = null;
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
