import type { MemorySessionState } from "@cv/api-client/session";
import { intakePorts } from "./client";
import { IntakeQueue, type IntakeRow } from "./orchestrator";

type Context = Parameters<typeof intakePorts>[1];

/** Queues outlive the dialog and the board: leaving the page keeps them running. */
const queues = new Map<string, { queue: IntakeQueue; context: Context }>();

export function startIntake(
  session: MemorySessionState,
  context: Context,
  rows: readonly IntakeRow[],
): IntakeQueue {
  const queue = new IntakeQueue(
    context.runId,
    rows,
    intakePorts(session, context),
  );
  queues.set(context.runId, { queue, context });
  void queue.run();
  return queue;
}

export function intakeFor(runId: string): IntakeQueue | null {
  return queues.get(runId)?.queue ?? null;
}

/** Retry with ports bound to the current session (it may have been renewed). */
export function retryIntake(
  session: MemorySessionState,
  runId: string,
  rowId: string,
): void {
  const entry = queues.get(runId);
  if (!entry) return;
  entry.queue.use(intakePorts(session, entry.context));
  void entry.queue.retry(rowId);
}

export function unfinishedIntake(): number {
  let count = 0;
  for (const { queue } of queues.values()) count += queue.unfinished();
  return count;
}

// Closing the app stops the queue: ask first while CVs are still being filed.
window.addEventListener("beforeunload", (event) => {
  const active = [...queues.values()].some(
    ({ queue }) => queue.snapshot().active,
  );
  if (active) event.preventDefault();
});
