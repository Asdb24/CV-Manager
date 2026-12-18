import type { ClientConfiguration } from "@cv/api-client/configuration";

export type AiQueueOrder = ClientConfiguration["screening"]["ai_queue_order"];

/** The one line staff read about the AI queue order when it follows keyword match
 * (screening.ai_queue_order): beside the queue panels only, never next to a CV, and
 * with no score, rank or matched word. It does not name the rule either: with the rule
 * told, the rows that already have an AI proposal mid-run would read as a keyword rank. */
export const AI_QUEUE_NOTE =
  "Thứ tự AI đọc hồ sơ có thể khác thứ tự nạp; mọi hồ sơ đều được đọc và thứ tự trên bảng không đổi.";

export function aiQueueNote(order: AiQueueOrder): string | null {
  return order === "keyword" ? AI_QUEUE_NOTE : null;
}

/** The line on a rescore run's AI queue: while the desktop still has CVs to send or the
 * server still has AI jobs of the run waiting or running, since the order applies on the
 * server until the last of them is read. */
export function rescoreQueueNote(
  order: AiQueueOrder,
  queue: Readonly<{ active: boolean; waiting: number; serverJobs: number }>,
): string | null {
  return queue.active && queue.waiting + queue.serverJobs > 0
    ? aiQueueNote(order)
    : null;
}
