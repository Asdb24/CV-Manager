import type { Definition, Quality } from "@cv/api-client/position";
import { criterionName } from "./criterion-name";
import { equalContent } from "./workspace-store";

type Issue = Quality["issues"][number];

function issueKeys(issues: readonly Issue[]): string[] {
  const keys: string[] = [];
  for (const { criterion_key: key } of issues) {
    if (key && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

export type NamedCriterion = { index: number; name: string };

/** The criteria behind these keys, with their place and name in the form. */
export function criteriaOf(
  keys: readonly string[],
  definition: Definition,
): NamedCriterion[] {
  return keys.flatMap((key) => {
    const index = definition.criteria.findIndex((item) => item.key === key);
    const criterion = definition.criteria[index];
    return criterion ? [{ index, name: criterionName(criterion, index) }] : [];
  });
}

/** The message, with the criteria it is about under the names the form shows. */
function qualityText(
  issues: readonly [Issue, ...Issue[]],
  definition: Definition,
): string {
  const names = criteriaOf(issueKeys(issues), definition).map(
    ({ name }) => name,
  );
  const { message } = issues[0];
  return names.length > 0 ? `${message} (${names.join("; ")})` : message;
}

function groupByCode(
  issues: readonly Issue[],
  severity: Issue["severity"],
  definition: Definition,
): [string, [Issue, ...Issue[]]][] {
  const present = new Set(
    definition.criteria.map((criterion) => criterion.key),
  );
  const byCode = new Map<string, [Issue, ...Issue[]]>();
  for (const issue of issues) {
    if (issue.severity !== severity) continue;
    if (issue.criterion_key && !present.has(issue.criterion_key)) continue;
    const same = byCode.get(issue.code);
    if (same) same.push(issue);
    else byCode.set(issue.code, [issue]);
  }
  return [...byCode];
}

/** What stops the approval: one entry for each problem, however many criteria have it. */
export function qualityErrors(
  issues: readonly Issue[],
  definition: Definition,
): { code: string; text: string; criteria: NamedCriterion[] }[] {
  return groupByCode(issues, "error", definition).map(([code, same]) => ({
    code,
    text: same[0].message,
    criteria: criteriaOf(issueKeys(same), definition),
  }));
}

/** Warnings grouped by code: one checkbox per kind, carrying every matching issue id. */
export function qualityWarnings(
  issues: readonly Issue[],
  definition: Definition,
): {
  code: string;
  ids: string[];
  text: string;
  criteria: NamedCriterion[];
}[] {
  return groupByCode(issues, "warning", definition).map(([code, same]) => {
    const ids = [...new Set(same.map((issue) => issue.id))];
    const text =
      code === "SEMANTIC_REVIEW"
        ? `Tôi đã đọc và kiểm tra nội dung của ${String(ids.length)} tiêu chí.`
        : qualityText(same, definition);
    return {
      code,
      ids,
      text,
      criteria: criteriaOf(issueKeys(same), definition),
    };
  });
}

/** Keeps only warning ids that still exist in `report`. */
export function keepPresentWarnings(
  reviewed: readonly string[],
  report: Quality | null,
): string[] {
  if (!report) return [];
  const valid = new Set(
    report.issues
      .filter((issue) => issue.severity === "warning")
      .map((issue) => issue.id),
  );
  return reviewed.filter((id) => valid.has(id));
}

function criterionIssueSlice(
  code: string,
  criterion: Definition["criteria"][number],
): unknown {
  switch (code) {
    case "WEIGHT_INVALID":
      return criterion.weight;
    case "CRITERION_INCOMPLETE":
    case "PROTECTED_FEATURE":
      return [criterion.title, criterion.description];
    case "LEVELS_INCOMPLETE":
      return criterion.levels.map((anchor) => anchor.level);
    case "LEVEL_DESCRIPTION_MISSING":
    case "DUPLICATE_LEVEL_DESCRIPTION":
      return criterion.levels.map((anchor) => [
        anchor.level,
        anchor.description,
      ]);
    case "EVIDENCE_UNDEFINED":
      return criterion.evidence_requirement;
    case "SOURCE_REFERENCE_REQUIRED":
      return criterion.source_ids;
    case "DURATION_INCOMPLETE":
    case "DURATION_RANGE_INVALID":
    case "DURATION_OVERLAP":
    case "DURATION_GAP":
      return criterion.levels.map((anchor) => [anchor.level, anchor.duration]);
    default:
      return criterion;
  }
}

function issueStillApplies(
  issue: Issue,
  before: Definition,
  after: Definition,
): boolean {
  const key = issue.criterion_key;
  if (key) {
    const afterMatches = after.criteria.filter(
      (criterion) => criterion.key === key,
    );
    if (afterMatches.length === 0) return false;
    if (issue.code === "SEMANTIC_REVIEW") return true;
    const beforeMatches = before.criteria.filter(
      (criterion) => criterion.key === key,
    );
    return equalContent(
      beforeMatches.map((criterion) =>
        criterionIssueSlice(issue.code, criterion),
      ),
      afterMatches.map((criterion) =>
        criterionIssueSlice(issue.code, criterion),
      ),
    );
  }
  if (issue.code === "WEIGHT_TOTAL_INVALID") {
    return equalContent(
      before.criteria.map((criterion) => criterion.weight),
      after.criteria.map((criterion) => criterion.weight),
    );
  }
  if (issue.code === "DUPLICATE_CRITERION") {
    return equalContent(
      before.criteria.map((criterion) => criterion.key),
      after.criteria.map((criterion) => criterion.key),
    );
  }
  if (issue.code === "DEFINITION_INCOMPLETE" || issue.field === "definition") {
    return (
      before.title === after.title &&
      before.criteria.length === after.criteria.length
    );
  }
  if (issue.field === "policy") {
    return equalContent(before.policy, after.policy);
  }
  if (issue.field === "declared_engine") {
    return equalContent(before.declared_engine, after.declared_engine);
  }
  return equalContent(before.criteria, after.criteria);
}

/**
 * Single rule for which stored quality issues still apply after a definition changes
 * (through editing, source attachment, copying a saved rubric, or applying an AI draft).
 */
export function reportAfterEdit(
  report: Quality | null,
  before: Definition,
  after: Definition,
): Quality | null {
  if (!report) return null;
  if (equalContent(before, after)) return report;
  if (!equalContent(before.declared_engine, after.declared_engine)) {
    return null;
  }
  const remaining = report.issues.filter((issue) =>
    issueStillApplies(issue, before, after),
  );
  const semanticKeys = new Set<string>();
  for (const issue of remaining) {
    if (issue.code === "SEMANTIC_REVIEW" && issue.criterion_key) {
      semanticKeys.add(issue.criterion_key);
    }
  }
  const criteriaKeys = after.criteria.map((criterion) => criterion.key.trim());
  const semanticComplete =
    new Set(criteriaKeys).size === criteriaKeys.length &&
    criteriaKeys.every((key) => key !== "" && semanticKeys.has(key));
  const nextIssues = semanticComplete
    ? remaining
    : remaining.filter((issue) => issue.code !== "SEMANTIC_REVIEW");
  if (nextIssues.length === 0) return null;
  if (nextIssues.length === report.issues.length) return report;
  return { ...report, issues: nextIssues };
}
