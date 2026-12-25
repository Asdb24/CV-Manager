import type { MemorySessionState } from "@cv/api-client/session";
import { intakePorts } from "./client";
import { IntakeQueue, type IntakeRow } from "./orchestrator";

type Context = Parameters<typeof intakePorts>[1];
type Entry = {
  session: MemorySessionState;
  queue: IntakeQueue;
  context: Context;
  owner: string;
  abort: AbortController;
  unsubscribe: () => void;
};

/** Queues outlive the dialog and the board: leaving the page keeps them running. */
const queues = new Map<string, Entry>();
const listeners = new Set<() => void>();
const watchedSessions = new WeakSet<MemorySessionState>();

function notify(): void {
  for (const listener of listeners) listener();
}

function dropEntry(runId: string, entry: Entry): void {
  entry.unsubscribe();
  entry.abort.abort();
  entry.queue.stop();
  queues.delete(runId);
}

function watchSession(session: MemorySessionState): void {
  if (watchedSessions.has(session)) return;
  watchedSessions.add(session);
  session.subscribe(() => {
    const currentOwner = actor(session);
    let changed = false;
    for (const [runId, entry] of queues) {
      if (entry.session !== session) continue;
      if (currentOwner === null || entry.owner !== currentOwner) {
        dropEntry(runId, entry);
        changed = true;
      }
    }
    if (changed) notify();
  });
}

/** The staff member a queue belongs to; a renewed session of the same person
 * keeps it, another account never sees it. Idempotency keys are per actor. */
function actor(session: MemorySessionState): string | null {
  const identity = session.identity();
  if (!identity) return null;
  return JSON.stringify([
    session.context.realmKey,
    session.context.origin,
    session.context.instanceId,
    identity.tenant_id,
    identity.user_id,
  ]);
}

function entryFor(session: MemorySessionState, runId: string): Entry | null {
  const entry = queues.get(runId);
  const owner = actor(session);
  return entry && owner !== null && entry.owner === owner ? entry : null;
}

export function startIntake(
  session: MemorySessionState,
  context: Context,
  rows: readonly IntakeRow[],
): IntakeQueue {
  const owner = actor(session);
  if (owner === null)
    throw new DOMException("SCREENING_SESSION_CHANGED", "AbortError");
  watchSession(session);
  // Another account's queues are stale here: drop them with their file data.
  for (const [runId, entry] of queues)
    if (entry.owner !== owner) dropEntry(runId, entry);
  const previous = queues.get(context.runId);
  if (previous) dropEntry(context.runId, previous);
  const abort = new AbortController();
  const queue = new IntakeQueue(
    context.runId,
    rows,
    intakePorts(session, context, abort.signal),
  );
  const unsubscribe = queue.subscribe(notify);
  queues.set(context.runId, {
    session,
    queue,
    context,
    owner,
    abort,
    unsubscribe,
  });
  notify();
  void queue.run();
  return queue;
}

export function intakeRunning(session: MemorySessionState): boolean {
  const owner = actor(session);
  if (owner === null) return false;
  for (const entry of queues.values()) {
    if (entry.owner === owner && entry.queue.snapshot().active) return true;
  }
  return false;
}

export function subscribeIntake(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function intakeFor(
  session: MemorySessionState,
  runId: string,
): IntakeQueue | null {
  return entryFor(session, runId)?.queue ?? null;
}

/** Retry with ports bound to the current session (it may have been renewed),
 * only for the person who started the queue. */
export function retryIntake(
  session: MemorySessionState,
  runId: string,
  rowId: string | null,
): void {
  const entry = entryFor(session, runId);
  if (!entry) return;
  watchSession(session);
  entry.session = session;
  entry.queue.use(intakePorts(session, entry.context, entry.abort.signal));
  void (rowId === null ? entry.queue.resume() : entry.queue.retry(rowId));
}

// Closing the app stops the queue: ask first while CVs are still being filed.
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (event) => {
    const active = [...queues.values()].some(
      (entry) =>
        actor(entry.session) === entry.owner && entry.queue.snapshot().active,
    );
    if (active) event.preventDefault();
  });
}
