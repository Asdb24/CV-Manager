import assert from "node:assert/strict";
import { test } from "node:test";
import {
  positionRecord,
  rubricRecord,
} from "../packages/api-client/src/position.ts";

const position = {
  id: "synthetic-position",
  company_id: "synthetic-company",
  title: "SYNTHETIC role",
  revision: 1,
  archived_at: null,
  current_jd_id: null,
  readiness: {
    authored_requirements: "absent",
    rubric_id: null,
    recommendation_policy_id: null,
    rating_contract: "ordinal-1-5-unknown-v1",
    rubric_binding: "unbound",
    ai_execution: "unavailable",
    total_out_of_5: null,
  },
};

test("generated position DTO retains the actual unavailable null", () => {
  const result = positionRecord(position);
  assert.deepEqual(result, position);
  assert.equal(result.readiness.total_out_of_5, null);
  assert.notEqual(result, position);
});

for (const value of [undefined, 0, false, "0", 4.5]) {
  test(`missing or fabricated score ${String(value)} is refused`, () => {
    const record = structuredClone(position);
    if (value === undefined) delete record.readiness.total_out_of_5;
    else record.readiness.total_out_of_5 = value;
    assert.throws(
      () => positionRecord(record),
      /POSITION_UNAVAILABLE_SCORE_CONTRACT_INVALID/,
    );
  });
}

test("unqualified rubric requires the server null binding and preserves fields", () => {
  const record = {
    id: "synthetic-rubric",
    execution_state: "unqualified",
    engine_binding_id: null,
  };
  assert.deepEqual(rubricRecord(record), record);
});

for (const value of [undefined, "synthetic-claimed-qualified-binding", false]) {
  test(`unqualified binding ${String(value)} is refused`, () => {
    const record = { execution_state: "unqualified" };
    if (value !== undefined) record.engine_binding_id = value;
    assert.throws(
      () => rubricRecord(record),
      /RUBRIC_UNQUALIFIED_BINDING_CONTRACT_INVALID/,
    );
  });
}
