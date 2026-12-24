// Pure approved-rubric cloning helpers (0 DB migrations, Node-testable).
// Always strips foreign source_ids and rebinds jd_id to the target position's JD,
// and never mutates the source rubric definition.
import type { Definition, Rubric } from "@cv/api-client/position";

export const CLONE_SUFFIX = " (bản sao)";
const DEFAULT_TITLE_BASE = "Bộ tiêu chí";
const TRAILING_CLONE_SUFFIX = /(?:\s*\(bản\s+sao\))+$/iu;
const GRAPHEME_SEGMENTER =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("vi", { granularity: "grapheme" })
    : null;

export type RubricTemplateSummary = {
  title: string;
  version: number;
  criteriaCount: number;
  weightTotal: string;
};

/** Keeps only unique approved rubrics sorted from newest version to oldest. */
export function approvedRubricsOf(rubrics: readonly Rubric[]): Rubric[] {
  const seen = new Set<string>();
  const approved: Rubric[] = [];
  for (const rubric of rubrics) {
    if (rubric.status !== "approved" || seen.has(rubric.id)) continue;
    seen.add(rubric.id);
    approved.push(rubric);
  }
  return approved.sort(
    (a, b) => b.version - a.version || b.created_at.localeCompare(a.created_at),
  );
}

/**
 * Trims a string to at most `maxChars` UTF-16 code units without splitting
 * a surrogate pair or grapheme cluster (such as combining Vietnamese diacritics).
 */
function sliceGraphemeSafe(text: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text;
  if (GRAPHEME_SEGMENTER) {
    let end = 0;
    for (const { segment } of GRAPHEME_SEGMENTER.segment(text)) {
      if (end + segment.length > maxChars) break;
      end += segment.length;
    }
    return text.slice(0, end);
  }
  let end = maxChars;
  if (end > 0) {
    const code = text.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  }
  return text.slice(0, end);
}

/**
 * Formats a cloned rubric title with a single " (bản sao)" suffix and honors
 * server `maxChars` when provided (never doubling the suffix).
 */
export function clonedRubricTitle(
  sourceTitle: string,
  maxChars?: number,
): string {
  const normalized = sourceTitle.normalize("NFC");
  const stripped = normalized.trim().replace(TRAILING_CLONE_SUFFIX, "").trim();
  const base = stripped || DEFAULT_TITLE_BASE;
  if (maxChars === undefined || !Number.isFinite(maxChars)) {
    return `${base}${CLONE_SUFFIX}`;
  }
  const limit = Math.floor(maxChars);
  if (limit <= 0) {
    return `${base}${CLONE_SUFFIX}`;
  }
  if (limit <= CLONE_SUFFIX.length) {
    return (
      sliceGraphemeSafe(base, limit).trimEnd() ||
      sliceGraphemeSafe(DEFAULT_TITLE_BASE, limit).trimEnd()
    );
  }
  const available = limit - CLONE_SUFFIX.length;
  const boundedBase = sliceGraphemeSafe(base, available).trimEnd();
  return `${boundedBase || sliceGraphemeSafe(DEFAULT_TITLE_BASE, available).trimEnd()}${CLONE_SUFFIX}`;
}

/**
 * Deep-clones an approved rubric definition for use as a draft on another position:
 * - Rebinds `jd_id` to `targetJdId` (never carries over a foreign position's JD).
 * - Clears every criterion's `source_ids` to `[]` (foreign sources cannot cross positions).
 * - Leaves `source` completely unmutated.
 */
export function cloneApprovedRubric(
  source: Definition,
  options: { targetJdId: string; maxTitleChars?: number | undefined },
): Definition {
  const copy = structuredClone(source);
  copy.jd_id = options.targetJdId;
  copy.title = clonedRubricTitle(source.title, options.maxTitleChars);
  copy.criteria = copy.criteria.map((criterion) => ({
    ...criterion,
    source_ids: [],
  }));
  return copy;
}

/** Compact metadata shown in the template picker before applying into the form. */
export function rubricTemplateSummary(rubric: Rubric): RubricTemplateSummary {
  return {
    title: rubric.definition.title.trim() || DEFAULT_TITLE_BASE,
    version: rubric.version,
    criteriaCount: rubric.definition.criteria.length,
    weightTotal: rubric.quality.weight_total,
  };
}
