import type { Definition } from "@cv/api-client/position";

/** A criterion as staff see it: its title, or its place in the form until it has one. */
export function criterionName(
  criterion: Pick<Definition["criteria"][number], "title">,
  index: number,
): string {
  return criterion.title.trim() || `Tiêu chí ${String(index + 1)}`;
}
