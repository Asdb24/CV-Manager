/** One cursor-paginated response consumed by `readAllPages`. */
export type CursorPageResult<
  T extends { readonly id: string },
  C extends string | number,
> = {
  readonly items: readonly T[];
  readonly next: C | null | undefined;
  readonly maxPageSize?: number | undefined;
};

/** Reads a positive integer page-size cap when the payload includes one. */
export function pageMaxLimit(
  meta: { readonly max_page_size?: unknown } | null | undefined,
): number | undefined {
  const value = meta?.max_page_size;
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : undefined;
}

/**
 * Reads every page of a cursor-paginated endpoint until the cursor ends or repeats,
 * deduplicating items by `id`, checking `signal` between pages, and forwarding the
 * server's `maxPageSize` (when reported on the first page) as `limit` on later pages.
 */
export async function readAllPages<
  T extends { readonly id: string },
  C extends string | number,
>(
  read: (
    after: C | null,
    limit: number | undefined,
    signal: AbortSignal,
  ) => Promise<CursorPageResult<T, C>>,
  signal: AbortSignal,
): Promise<T[]> {
  const seenIds = new Set<string>();
  const seenCursors = new Set<C>();
  const items: T[] = [];
  let after: C | null = null;
  let limit: number | undefined;
  for (;;) {
    signal.throwIfAborted();
    const page = await read(after, limit, signal);
    signal.throwIfAborted();
    limit ??= page.maxPageSize;
    for (const item of page.items) {
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      items.push(item);
    }
    const next = page.next;
    if (next === null || next === undefined || seenCursors.has(next)) break;
    seenCursors.add(next);
    after = next;
  }
  signal.throwIfAborted();
  return items;
}
