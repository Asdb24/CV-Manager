import type { DeleteTarget } from "../deletion/run";

export type Selection = ReadonlyMap<string, DeleteTarget>;

export function withItems(
  selection: Selection,
  items: readonly DeleteTarget[],
  selected: boolean,
): Selection {
  const next = new Map(selection);
  for (const item of items) {
    if (selected) next.set(item.id, item);
    else next.delete(item.id);
  }
  return next;
}

export function pageState(
  selection: Selection,
  items: readonly DeleteTarget[],
): boolean | "indeterminate" {
  if (items.length === 0) return false;
  let count = 0;
  for (const item of items) {
    if (selection.has(item.id)) count += 1;
  }
  if (count === 0) return false;
  if (count === items.length) return true;
  return "indeterminate";
}

export type ReadPage = (
  after: string | null,
  signal: AbortSignal,
) => Promise<{
  items: readonly DeleteTarget[];
  next_after: string | null;
}>;

export async function readAll(
  read: ReadPage,
  signal: AbortSignal,
): Promise<DeleteTarget[]> {
  const seen = new Set<string>();
  const items: DeleteTarget[] = [];
  let after: string | null = null;
  for (;;) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const page = await read(after, signal);
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    for (const item of page.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
    if (page.next_after === null) return items;
    after = page.next_after;
  }
}
