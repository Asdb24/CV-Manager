/**
 * No answer, a timeout, a throttle or a server failure: the command may have been stored.
 * Resending it under the same idempotency key is safe; any other refusal stored nothing.
 */
export function outcomeUnknown(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

/**
 * The idempotency key of the last command whose outcome is not settled. The same content
 * is resent under the same key, so the server replays it; changed content is a new command
 * and gets a new key, which the server would otherwise refuse as a conflict.
 */
export class RetryKey {
  #sent: { content: string; key: string } | null = null;

  for(content: unknown): string {
    const text = JSON.stringify(content);
    if (this.#sent?.content !== text)
      this.#sent = { content: text, key: crypto.randomUUID() };
    return this.#sent.key;
  }

  settle(): void {
    this.#sent = null;
  }
}
