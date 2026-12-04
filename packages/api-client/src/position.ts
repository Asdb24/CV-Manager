/** Types from the actual generated staff schema, shared by the authoring UI. */
import type { components } from "./generated/staff";

export type Position = components["schemas"]["PositionRecord"];
export type PositionPage = components["schemas"]["PositionPage"];
export type PositionRestore = components["schemas"]["PositionGuard"];
export type PositionRestoreCommand =
  components["schemas"]["PositionRestoreResult"];
export type JD = components["schemas"]["JDRecord"];
export type Rubric = components["schemas"]["RubricRecord"];
export type Definition = components["schemas"]["RubricDefinition"];
export type Criterion = components["schemas"]["CriterionDefinition"];
export type JobSource = components["schemas"]["SourceRecord"];
export type Policy = components["schemas"]["RecommendationPolicy"];
export type Quality = components["schemas"]["RubricQuality"];
export type RubricWrite = components["schemas"]["RubricWrite"];
export type SourceWrite = components["schemas"]["SourceWrite"];
export type Bounds = components["schemas"]["RubricBounds"];
export type RubricDraftRequest = components["schemas"]["RubricDraftRequest"];
export type RubricDraftState = components["schemas"]["RubricDraftState"];
export type RubricDraftResult = components["schemas"]["RubricDraftResult"];

/** The locked transport helper omits null-only members in its mapped type.
 * Require the actual server members before exposing the complete generated DTO;
 * missing members are errors, never client-filled score or binding defaults.
 */
export function positionRecord(
  value: Omit<Position, "readiness"> & {
    readiness: Omit<Position["readiness"], "total_out_of_5">;
  },
): Position {
  if (
    !("total_out_of_5" in value.readiness) ||
    value.readiness.total_out_of_5 !== null
  )
    throw new Error("POSITION_UNAVAILABLE_SCORE_CONTRACT_INVALID");
  return {
    ...value,
    readiness: {
      ...value.readiness,
      total_out_of_5: value.readiness.total_out_of_5,
    },
  };
}

export function rubricRecord(value: Omit<Rubric, "engine_binding_id">): Rubric {
  if (!("engine_binding_id" in value) || value.engine_binding_id !== null)
    throw new Error("RUBRIC_UNQUALIFIED_BINDING_CONTRACT_INVALID");
  return { ...value, engine_binding_id: value.engine_binding_id };
}
