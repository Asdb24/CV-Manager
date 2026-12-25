import type { Definition, JobSource, Rubric } from "@cv/api-client/position";
import { reusedKeys } from "./criterion-key";
import { blankDefinition, defaultRubricTitle } from "./workspace-store";

export interface ReusedRubric {
  companyName: string | null;
  positionTitle: string;
  version: number;
}

export interface ReuseTarget {
  positionTitle: string;
  jdId: string;
  sources: readonly JobSource[];
  rubrics: readonly Rubric[];
}

export function reusedDefinition(
  source: Definition,
  target: ReuseTarget,
): Definition {
  const history = new Set<string>();
  for (const rubric of target.rubrics) {
    for (const criterion of rubric.definition.criteria) {
      history.add(criterion.key);
    }
  }
  const keys = reusedKeys(
    source.criteria.map((criterion) => criterion.key),
    history,
  );
  const approvedSourceIds = target.sources
    .filter((item) => item.status === "approved")
    .map((item) => item.id);
  const previous = target.rubrics.at(-1)?.definition;
  const title =
    previous && previous.title.trim() !== ""
      ? previous.title
      : defaultRubricTitle(target.positionTitle);
  const base = blankDefinition(target.jdId, title);
  return {
    ...base,
    declared_engine: previous?.declared_engine
      ? structuredClone(previous.declared_engine)
      : base.declared_engine,
    policy: source.policy ? structuredClone(source.policy) : base.policy,
    criteria: source.criteria.map((criterion, index) => ({
      // Copy field by field so any field added later never crosses to another client.
      key: keys[index] ?? criterion.key,
      title: criterion.title,
      description: criterion.description,
      feature_kind: criterion.feature_kind,
      weight: criterion.weight,
      levels: structuredClone(criterion.levels),
      evidence_requirement: criterion.evidence_requirement,
      mandatory: structuredClone(criterion.mandatory),
      source_ids: [...approvedSourceIds],
    })),
  };
}
