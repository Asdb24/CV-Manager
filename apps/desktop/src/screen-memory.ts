import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { staffAuthorityKey } from "@cv/api-client/company";
import type { MemorySessionState } from "@cv/api-client/session";

// In-memory screen state (filters, search terms, pagination, ticked rows) scoped to
// the current signed-in staff authority. Never written to browser storage or the URL,
// and wiped whenever the session signs out or switches accounts.
let activeScope: string | null = null;
let activeSession: MemorySessionState | null = null;
const memory = new Map<string, unknown>();
const subscribedSessions = new WeakSet<MemorySessionState>();

function scopeOf(session: MemorySessionState | undefined): string | null {
  if (!session) return null;
  const candidate: Partial<MemorySessionState> = session;
  if (
    typeof candidate.identity !== "function" ||
    typeof candidate.ticket !== "function" ||
    candidate.context === undefined
  ) {
    return null;
  }
  return staffAuthorityKey(session);
}

function watchSession(session: MemorySessionState): void {
  if (subscribedSessions.has(session)) return;
  const candidate: Partial<MemorySessionState> = session;
  if (typeof candidate.subscribe !== "function") return;
  subscribedSessions.add(session);
  session.subscribe(() => {
    if (activeSession === session && scopeOf(session) !== activeScope) {
      clearScreenMemory();
    }
  });
}

function syncScope(
  scope: string | null,
  session: MemorySessionState | undefined,
): boolean {
  if (scope === null || !session) return false;
  watchSession(session);
  if (activeScope !== scope) {
    memory.clear();
    activeScope = scope;
  }
  activeSession = session;
  return true;
}

/** Drops every remembered screen value immediately (called on logout or account change). */
export function clearScreenMemory(): void {
  memory.clear();
  activeScope = null;
  activeSession = null;
}

/** Stores one screen value in RAM for the current signed-in account. */
export function rememberScreen(
  session: MemorySessionState | undefined,
  key: string,
  value: unknown,
): void {
  const scope = scopeOf(session);
  if (!syncScope(scope, session)) return;
  memory.set(key, value);
}

/** Reads and removes one remembered value; returns null when absent or for another account. */
export function takeScreen(
  session: MemorySessionState | undefined,
  key: string,
): unknown {
  const scope = scopeOf(session);
  if (!syncScope(scope, session)) return null;
  if (!memory.has(key)) return null;
  const value = memory.get(key);
  memory.delete(key);
  return value;
}

/**
 * State backed by per-account RAM memory. Reads once in `useState`'s initializer so a
 * remounted screen fetches with its remembered filter on the first request, and writes
 * updates in an effect. Without a signed-in authority it behaves like plain `useState`.
 */
export function useScreenMemory<T>(
  session: MemorySessionState | undefined,
  key: string,
  initial: T,
): [T, Dispatch<SetStateAction<T>>] {
  const scope = scopeOf(session);
  const [value, setValue] = useState<T>(() => {
    if (!syncScope(scope, session)) return initial;
    return memory.has(key) ? (memory.get(key) as T) : initial;
  });
  const tracked = useRef({ scope, key });
  if (tracked.current.scope !== scope || tracked.current.key !== key) {
    tracked.current = { scope, key };
    const next =
      syncScope(scope, session) && memory.has(key)
        ? (memory.get(key) as T)
        : initial;
    if (!Object.is(value, next)) setValue(() => next);
  }
  useEffect(() => {
    if (!syncScope(scope, session)) return;
    memory.set(key, value);
  }, [scope, session, key, value]);
  return [value, setValue];
}
