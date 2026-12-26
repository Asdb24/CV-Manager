import assert from "node:assert/strict";
import { test } from "node:test";
import {
  positionRecord,
  rubricRecord,
} from "../packages/api-client/src/position.ts";
import { assistantStatus } from "../apps/desktop/src/positions/assistant-status.ts";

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

test("the rubric assistant's live line says each step once and then what the draft holds", () => {
  const turn = (state, extra = {}) => ({
    requirement: "Kinh nghiệm Python (hư cấu)",
    draftId: "draft-1",
    state,
    error: null,
    ...extra,
  });
  const draft = (state, extra = {}) => ({
    state,
    queue_ahead: 0,
    result: null,
    message: null,
    error_code: null,
    ...extra,
  });
  assert.equal(assistantStatus(undefined), "");
  assert.equal(assistantStatus(turn(null)), "Đã gửi yêu cầu cho AI.");
  assert.equal(
    assistantStatus(turn(draft("queued", { queue_ahead: 2 }))),
    "Đang chờ lượt chạy AI (còn 2 việc trước).",
  );
  assert.match(assistantStatus(turn(draft("running"))), /^AI đang soạn/u);
  const completedDraft = draft("completed", {
    result: {
      turn: 2,
      definition: { criteria: [{ key: "a" }, { key: "b" }, { key: "c" }] },
    },
  });
  const doneManual = assistantStatus(turn(completedDraft, { applied: false }));
  assert.match(doneManual, /^AI đã soạn xong bản nháp lượt 2: 3 tiêu chí\./u);
  // When not yet applied (e.g. staff declined replacing dirty form), keep manual wording.
  assert.match(
    doneManual,
    /Nhân viên xem lại rồi tự quyết định có đưa vào biểu mẫu hay không\./u,
  );
  const doneApplied = assistantStatus(turn(completedDraft, { applied: true }));
  assert.match(doneApplied, /^AI đã soạn xong bản nháp lượt 2: 3 tiêu chí\./u);
  assert.match(doneApplied, /Đã đưa vào biểu mẫu; kiểm tra rồi bấm duyệt\./u);
  // A refusal or a failure has its own alert: the status line stays quiet.
  assert.equal(assistantStatus(turn(null, { error: "Bị từ chối." })), "");
  assert.equal(assistantStatus(turn(null, { draftId: null })), "");
  assert.equal(assistantStatus(turn(draft("failed"))), "");
  assert.equal(assistantStatus(turn(draft("expired"))), "");
});
