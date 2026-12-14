// Pure rules of the comparison. Type imports only, so Node can run this file in tests.
import type {
  AiCriterionProposal,
  AiQuote,
  AssessmentContext,
  AssessmentRecord,
} from "@cv/api-client/assessment";
import type { ReportRow } from "@cv/api-client/report";

export const MIN_COMPARED = 2;
export const MAX_COMPARED = 4;
export const RUBRIC_MISMATCH =
  "Chỉ so sánh được hồ sơ cùng phiên bản bộ tiêu chí";

/** What `#compare/<positionId>/<a,b,c>` asks for; ids are deduplicated, at most four. */
export type CompareTarget = {
  positionId: string | null;
  applicationIds: string[];
};

function decode(part: string): string | null {
  try {
    const value = decodeURIComponent(part).trim();
    return value === "" ? null : value;
  } catch {
    return null;
  }
}

/** The parts after `compare/` in the hash; an unreadable part is left out. */
export function parseCompareTarget(
  position: string | undefined,
  applications: string | undefined,
): CompareTarget {
  const ids = (applications ?? "")
    .split(",")
    .map(decode)
    .filter((id): id is string => id !== null);
  return {
    positionId: position ? decode(position) : null,
    applicationIds: Array.from(new Set(ids)).slice(0, MAX_COMPARED),
  };
}

export function compareHash(
  positionId: string | null,
  applicationIds: readonly string[] = [],
): string {
  if (!positionId) return "compare";
  const ids = applicationIds.map(encodeURIComponent).join(",");
  return `compare/${encodeURIComponent(positionId)}${ids ? `/${ids}` : ""}`;
}

/**
 * Why `row` cannot join the rows already chosen, or null when it can. Rows compared together
 * belong to one position and its one pinned rubric version.
 */
export function selectionBlock(
  chosen: readonly ReportRow[],
  row: ReportRow,
): string | null {
  if (chosen.some((item) => item.application_id === row.application_id))
    return null;
  if (row.rubric_version === null) return "Hồ sơ chưa gắn bộ tiêu chí";
  const first = chosen[0];
  if (!first) return null;
  if (first.position_id !== row.position_id)
    return "Chỉ so sánh hồ sơ cùng vị trí";
  if (first.rubric_version !== row.rubric_version) return RUBRIC_MISMATCH;
  if (chosen.length >= MAX_COMPARED)
    return `Đã chọn đủ ${String(MAX_COMPARED)} hồ sơ`;
  return null;
}

/** What the comparison bar says when a row that cannot join is ticked: the reason in view. */
export function refusalText(block: string): string {
  return `Không chọn được hồ sơ này: ${block.charAt(0).toLocaleLowerCase("vi")}${block.slice(1)}.`;
}

/** Applications grouped by the rubric version their assessment context is pinned to. */
export type RubricGroup = {
  rubricId: string | null;
  version: number | null;
  applicationIds: string[];
};

export function rubricGroups(
  contexts: readonly AssessmentContext[],
): RubricGroup[] {
  const groups: RubricGroup[] = [];
  for (const context of contexts) {
    const group = groups.find((item) => item.rubricId === context.rubric_id);
    if (group) group.applicationIds.push(context.application_id);
    else
      groups.push({
        rubricId: context.rubric_id,
        version: context.rubric_version,
        applicationIds: [context.application_id],
      });
  }
  return groups;
}

/** Every context is pinned to the same rubric definition, so their criteria line up. */
export function sameRubric(contexts: readonly AssessmentContext[]): boolean {
  const first = contexts[0]?.rubric_id ?? null;
  return (
    first !== null && contexts.every((context) => context.rubric_id === first)
  );
}

/** The newest staff assessment made against the rubric the context is pinned to. */
export function confirmedRecord(
  context: AssessmentContext,
): AssessmentRecord | null {
  const latest = context.history[0];
  return latest && latest.rubric_definition_id === context.rubric_id
    ? latest
    : null;
}

/**
 * The level staff confirmed: a number, null for Unknown (never 0), or "none" when no
 * saved assessment rates this criterion.
 */
export type ConfirmedLevel = number | null | "none";

export function confirmedLevel(
  context: AssessmentContext,
  criterionKey: string,
): ConfirmedLevel {
  const rating = confirmedRecord(context)?.ratings.find(
    (item) => item.criterion_key === criterionKey,
  );
  return rating ? rating.level : "none";
}

/**
 * The facts the confirmed rating cites, as the assessment recorded them: a fact corrected or
 * rejected since still shows the basis the level was saved on.
 */
export function confirmedFacts(
  context: AssessmentContext,
  criterionKey: string,
): AssessmentRecord["ratings"][number]["evidence"] {
  const rating = confirmedRecord(context)?.ratings.find(
    (item) => item.criterion_key === criterionKey,
  );
  return rating?.evidence ?? [];
}

/** The AI's reading of a criterion, when its proposal was made for this rubric. */
export function aiItem(
  context: AssessmentContext,
  criterionKey: string,
): AiCriterionProposal | null {
  const proposal = context.proposal;
  if (!proposal || proposal.rubric_definition_id !== context.rubric_id)
    return null;
  return (
    proposal.criteria.find((item) => item.criterion_key === criterionKey) ??
    null
  );
}

const QUOTE_RANK: Record<AiQuote["kind"], number> = {
  SUPPORTED: 0,
  CONTEXTUAL: 1,
  DECLARED: 2,
};

/** The strongest quote: one with a result before one with context before a bare listing. */
export function topQuote(item: AiCriterionProposal | null): AiQuote | null {
  if (!item) return null;
  let best: AiQuote | null = null;
  for (const quote of item.quotes)
    if (!best || QUOTE_RANK[quote.kind] < QUOTE_RANK[best.kind]) best = quote;
  return best;
}

/**
 * How far apart the confirmed levels are: highest minus lowest. Unknown and unrated are left
 * out, never counted as 0; fewer than two known levels give null.
 */
export function levelSpread(levels: readonly ConfirmedLevel[]): number | null {
  const numbers = levels.filter(
    (level): level is number => typeof level === "number",
  );
  if (numbers.length < 2) return null;
  return Math.max(...numbers) - Math.min(...numbers);
}

/** The criteria whose spread is the largest; none when no criterion differs. */
export function widestCriteria(
  spreads: ReadonlyMap<string, number | null>,
): Set<string> {
  let widest = 0;
  for (const spread of spreads.values())
    if (spread !== null && spread > widest) widest = spread;
  const keys = new Set<string>();
  if (widest === 0) return keys;
  for (const [key, spread] of spreads) if (spread === widest) keys.add(key);
  return keys;
}
