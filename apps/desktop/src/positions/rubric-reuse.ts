import type { Definition, JobSource, Rubric } from "@cv/api-client/position";
import { reusedKeys } from "./criterion-key";
import { defaultApprovedSourceIds } from "./jd-source";
import { DEFAULT_ENGINE, authoredPolicy } from "./rubric-policy";
import { blankDefinition, defaultRubricTitle } from "./workspace-store";

export function prepareCopiedDefinition(
  source: Definition,
  currentJdId: string | null,
): { next: Definition; copiedFrom: string | null } {
  const copy = structuredClone(source);
  const jdId = currentJdId ?? "";
  const copiedFrom =
    jdId !== "" && copy.jd_id !== "" && copy.jd_id !== jdId ? copy.jd_id : null;
  return {
    next: {
      ...copy,
      jd_id: jdId || copy.jd_id,
      policy: authoredPolicy(copy.policy),
      declared_engine: copy.declared_engine ?? { ...DEFAULT_ENGINE },
    },
    copiedFrom,
  };
}

export interface ReusedRubric {
  companyName: string | null;
  positionTitle: string;
  version: number;
}

interface ReuseTarget {
  positionTitle: string;
  jdId: string;
  sources: readonly JobSource[];
  rubrics: readonly Rubric[];
  sourceLimit?: number | undefined;
  otherCompany?: boolean | undefined;
}

export function reusedDefinition(
  source: Definition,
  target: ReuseTarget,
): Definition {
  const otherCompany = target.otherCompany === true;
  const keys = otherCompany
    ? []
    : reusedKeys(
        source.criteria.map((criterion) => criterion.key),
        new Set(
          target.rubrics.flatMap((rubric) =>
            rubric.definition.criteria.map((criterion) => criterion.key),
          ),
        ),
      );
  const approvedSourceIds = defaultApprovedSourceIds(
    target.sources,
    target.sourceLimit,
  );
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
    policy: authoredPolicy(source.policy),
    criteria: source.criteria.map((criterion, index) => ({
      // Copy field by field so any field added later never crosses to another client.
      key: otherCompany ? "" : (keys[index] ?? criterion.key),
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
