/**
 * Pure decisions of the intake that read lists from the server: which stored
 * CV may be reused, and which candidates are exact duplicates. No imports with
 * runtime effects, so the client tests run them directly.
 */

export type StoredPdf = Readonly<{
  document_id: string | null;
  content_digest: string;
  version_number: number;
  removed_at: string | null;
  invalidated_at: string | null;
}>;

export type PdfChoice =
  | { kind: "reuse"; documentId: string }
  | { kind: "upload"; duplicate: boolean };

/**
 * Reuse a stored PDF only when it is the newest one staff can open: that is
 * the version the AI job reads (`cv.ai_source_upload_v1` without a document).
 * The same bytes as an older version are uploaded again as the newest, with
 * the duplicate confirmation the server asks for, so extraction, the AI and the
 * board all read the CV staff confirmed in the batch.
 */
export function pdfChoice(
  items: readonly StoredPdf[],
  digest: string,
): PdfChoice {
  const open = items.filter(
    (item) => item.removed_at === null && item.invalidated_at === null,
  );
  const newest = open.reduce<StoredPdf | null>(
    (best, item) =>
      best === null || item.version_number > best.version_number ? item : best,
    null,
  );
  if (newest?.content_digest === digest && newest.document_id !== null)
    return { kind: "reuse", documentId: newest.document_id };
  return {
    kind: "upload",
    duplicate: open.some((item) => item.content_digest === digest),
  };
}

/** Read every page of a cursor list, at most `cap` pages; null when the cap
 * stops it first, so a caller never concludes from a partial list. */
export async function allPages<T, C>(
  read: (
    after: C | null,
  ) => Promise<{ items: readonly T[]; next_after: C | null }>,
  cap: number,
): Promise<T[] | null> {
  const found: T[] = [];
  let after: C | null = null;
  for (let page = 0; page < cap; page += 1) {
    const result = await read(after);
    found.push(...result.items);
    if (result.next_after === null) return found;
    after = result.next_after;
  }
  return null;
}

export type Contact = Readonly<{
  id: string;
  email: string | null;
  phone: string | null;
}>;

export const contactKey = {
  email: (value: string) => value.trim().toLocaleLowerCase("en"),
  phone: (value: string) => value.replace(/\D/gu, ""),
};

/** Candidates whose email or phone equals the person's, not merely contains it. */
export function exactContacts<T extends Contact>(
  items: readonly T[],
  person: Readonly<{ email: string; phone: string }>,
): T[] {
  const email = contactKey.email(person.email);
  const phone = contactKey.phone(person.phone);
  const found = new Map<string, T>();
  for (const item of items) {
    const sameEmail = !!email && contactKey.email(item.email ?? "") === email;
    const samePhone = !!phone && contactKey.phone(item.phone ?? "") === phone;
    if (sameEmail || samePhone) found.set(item.id, item);
  }
  return [...found.values()];
}
