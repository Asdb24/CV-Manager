import type { Definition } from "@cv/api-client/position";

const KEY_MAX = 64;

function ascii(text: string): string {
  const folded = text.toLowerCase().replaceAll("đ", "d");
  return folded.normalize("NFD").replace(/\p{Mn}/gu, "");
}

function uniqueKey(base: string, used: Set<string>): string {
  const root = base.slice(0, KEY_MAX).replace(/_+$/u, "");
  let key = root;
  let number = 1;
  while (used.has(key)) {
    number += 1;
    const suffix = `_${String(number)}`;
    const prefix = root.slice(0, KEY_MAX - suffix.length).replace(/_+$/u, "");
    key = `${prefix}${suffix}`;
  }
  used.add(key);
  return key;
}

function nextKey(title: string, used: Set<string>): string {
  const cleaned = ascii(title).replace(/[^a-z0-9]+/gu, "_");
  let base = cleaned.replace(/^_+|_+$/gu, "");
  if (!/^[a-z]/u.test(base)) {
    base = base ? `tieu_chi_${base}` : "tieu_chi";
  }
  return uniqueKey(base, used);
}

/**
 * Keeps keys absent from `history` and suffixes colliding ones (`_2`, `_3`, …)
 * without colliding with `history` or any key already in `keys`.
 */
export function reusedKeys(
  keys: readonly string[],
  history: ReadonlySet<string>,
): string[] {
  const used = new Set<string>(history);
  for (const key of keys) used.add(key);
  return keys.map((key) => (history.has(key) ? uniqueKey(key, used) : key));
}

/**
 * Empties the key of each criterion that was renamed, so that the new name makes a new one:
 * a key made from the old name could carry another client's. Keys in `kept` never change.
 */
export function withoutRenamedKeys(
  previous: Definition["criteria"],
  next: Definition["criteria"],
  kept: ReadonlySet<string>,
): Definition["criteria"] {
  if (next.length !== previous.length) return next;
  return next.map((criterion, index) => {
    const before = previous[index];
    return before?.key === criterion.key &&
      before.title !== criterion.title &&
      !kept.has(criterion.key)
      ? { ...criterion, key: "" }
      : criterion;
  });
}

/** Fills only empty criterion keys, matching server `criterion_keys` and keeping existing keys. */
export function withCriterionKeys(
  definition: Definition,
  taken: Iterable<string> = [],
): Definition {
  if (definition.criteria.every((criterion) => criterion.key.trim() !== ""))
    return definition;
  const used = new Set<string>(taken);
  for (const criterion of definition.criteria) {
    const key = criterion.key.trim();
    if (key !== "") used.add(key);
  }
  return {
    ...definition,
    criteria: definition.criteria.map((criterion) =>
      criterion.key.trim() === ""
        ? { ...criterion, key: nextKey(criterion.title, used) }
        : criterion,
    ),
  };
}
