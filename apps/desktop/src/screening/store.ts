import type { MemorySessionState } from "@cv/api-client/session";
import { intakePorts } from "./client";
import { IntakeQueue, type IntakeRow } from "./orchestrator";

type Context = Parameters<typeof intakePorts>[1];
type Entry = { queue: IntakeQueue; context: Context; owner: string };

/** Queues outlive the dialog and the board: leaving the page keeps them running. */
const queues = new Map<string, Entry>();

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
  // Another account's queues are stale here: drop them with their file data.
  for (const [runId, entry] of queues)
    if (entry.owner !== owner) {
      entry.queue.stop();
      queues.delete(runId);
    }
  const queue = new IntakeQueue(
    context.runId,
    rows,
    intakePorts(session, context),
  );
  queues.set(context.runId, { queue, context, owner });
  void queue.run();
  return queue;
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
  entry.queue.use(intakePorts(session, entry.context));
  void (rowId === null ? entry.queue.resume() : entry.queue.retry(rowId));
}

// Closing the app stops the queue: ask first while CVs are still being filed.
window.addEventListener("beforeunload", (event) => {
  const active = [...queues.values()].some(
    ({ queue }) => queue.snapshot().active,
  );
  if (active) event.preventDefault();
});
