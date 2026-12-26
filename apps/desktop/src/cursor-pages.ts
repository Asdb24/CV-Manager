/** Cursor pagination with a stack of previous cursors so staff can step back one page. */
export type CursorPage = {
  after: string | null;
  before: readonly (string | null)[];
};

export const FIRST_PAGE: CursorPage = { after: null, before: [] };

/** Moves to the next page, remembering the current cursor so "Trang trước" can return. */
export function nextPage<T extends CursorPage>(page: T, next: string): T {
  return {
    ...page,
    after: next,
    before: [...page.before, page.after],
  };
}

/** Steps back one page; returns `page` unchanged when already on the first page. */
export function previousPage<T extends CursorPage>(page: T): T {
  if (page.before.length === 0) return page;
  const after = page.before[page.before.length - 1] ?? null;
  return {
    ...page,
    after,
    before: page.before.slice(0, -1),
  };
}

/** Returns to the first page while keeping every other query field (such as search text). */
export function firstPage<T extends CursorPage>(page: T): T {
  if (page.after === null && page.before.length === 0) return page;
  return {
    ...page,
    after: null,
    before: [],
  };
}
