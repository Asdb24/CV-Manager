import type { Definition, Quality } from "@cv/api-client/position";

type Issue = Quality["issues"][number];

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

/** What stops the approval: one line for each problem, however many criteria have it. */
export function qualityErrors(
  issues: readonly Issue[],
  definition: Definition,
): { code: string; text: string }[] {
  const byCode = new Map<string, [Issue, ...Issue[]]>();
  for (const issue of issues) {
    if (issue.severity !== "error") continue;
    const same = byCode.get(issue.code);
    if (same) same.push(issue);
    else byCode.set(issue.code, [issue]);
  }
  return [...byCode].map(([code, same]) => ({
    code,
    text: qualityText(same, definition),
  }));
}
