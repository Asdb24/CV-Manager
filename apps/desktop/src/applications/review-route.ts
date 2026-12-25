/** Hash route (without `#`) for the review screen, optionally carrying the screening run it came from. */
export function reviewHash(
  applicationId: string,
  runId?: string | null,
): string {
  const base = `review/${encodeURIComponent(applicationId)}`;
  return runId ? `${base}/${encodeURIComponent(runId)}` : base;
}
