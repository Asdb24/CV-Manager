import { MAX_TRANSFER_TIMEOUT_MS } from "@cv/api-client/session";

/**
 * Byte uploads get their own deadline: 2 minutes plus one second per 32 KiB
 * (a slow ~32 KiB/s link), never below the control timeout and capped by the
 * session's transfer ceiling.
 */
export function pdfUploadTimeoutMs(bytes: number, controlMs: number): number {
  const scaled = 120_000 + Math.ceil(Math.max(0, bytes) / 32_768) * 1_000;
  return Math.min(MAX_TRANSFER_TIMEOUT_MS, Math.max(controlMs, scaled));
}

/**
 * Reading a CV or scanning its links may wait up to 10 s for the single server
 * PDF/scan slot plus up to worker_task_timeout_ms (60 s) of extraction. Two
 * minutes lets a slow read finish instead of aborting on the 10 s control
 * timeout and leaving the next queued request to hit the still-locked slot.
 */
export const PDF_READING_TIMEOUT_MS = 120_000;
