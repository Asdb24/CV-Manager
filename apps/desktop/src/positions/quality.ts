import type { Definition, Quality } from "@cv/api-client/position";

type Issue = Quality["issues"][number];

function issueKeys(issues: readonly Issue[]): string[] {
  const keys: string[] = [];
  for (const { criterion_key: key } of issues) {
    if (key && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

/** The message, with the criteria it is about under the names the form shows. */
export function qualityText(
  issues: readonly [Issue, ...Issue[]],
  definition: Definition,
): string {
  const names = issues.flatMap(({ criterion_key: key }) =>
    key
      ? [definition.criteria.find((c) => c.key === key)?.title.trim() || key]
      : [],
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

/** What stops the approval: one line for each problem, however many criteria have it. */
export function qualityErrors(
  issues: readonly Issue[],
  definition: Definition,
): { code: string; text: string; keys: string[] }[] {
  return groupByCode(issues, "error", definition).map(([code, same]) => ({
    code,
    text: qualityText(same, definition),
    keys: issueKeys(same),
  }));
}

/** Warnings grouped by code: one checkbox per kind, carrying every matching issue id. */
export function qualityWarnings(
  issues: readonly Issue[],
  definition: Definition,
): { code: string; ids: string[]; text: string; keys: string[] }[] {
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
      keys: issueKeys(same),
    };
  });
}
