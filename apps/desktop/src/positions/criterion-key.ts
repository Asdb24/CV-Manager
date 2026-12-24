import type { Definition } from "@cv/api-client/position";

const KEY_MAX = 64;

function ascii(text: string): string {
  const folded = text.toLowerCase().replaceAll("đ", "d");
  return folded.normalize("NFD").replace(/\p{Mn}/gu, "");
}

function nextKey(title: string, used: Set<string>): string {
  const cleaned = ascii(title).replace(/[^a-z0-9]+/gu, "_");
  let base = cleaned.replace(/^_+|_+$/gu, "");
  if (!/^[a-z]/u.test(base)) {
    base = base ? `tieu_chi_${base}` : "tieu_chi";
  }
  base = base.slice(0, KEY_MAX).replace(/_+$/u, "");
  let key = base;
  let number = 1;
  while (used.has(key)) {
    number += 1;
    const suffix = `_${String(number)}`;
    const prefix = base.slice(0, KEY_MAX - suffix.length).replace(/_+$/u, "");
    key = `${prefix}${suffix}`;
  }
  used.add(key);
  return key;
}

/** Fills only empty criterion keys, matching server `criterion_keys` and keeping existing keys. */
export function withCriterionKeys(definition: Definition): Definition {
  const used = new Set(
    definition.criteria
      .map((criterion) => criterion.key.trim())
      .filter((key) => key !== ""),
  );
  if (definition.criteria.every((criterion) => criterion.key.trim() !== ""))
    return definition;
  return {
    ...definition,
    criteria: definition.criteria.map((criterion) =>
      criterion.key.trim() === ""
        ? { ...criterion, key: nextKey(criterion.title, used) }
        : criterion,
    ),
  };
}
