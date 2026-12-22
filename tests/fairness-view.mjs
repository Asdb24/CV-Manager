import assert from "node:assert/strict";
import test from "node:test";
import * as fairness from "../apps/desktop/src/applications/fairness.ts";

const {
  FAIRNESS_INTRO,
  FAIRNESS_NOTE,
  SWAP_LABELS,
  aiVerdict,
  differingLevels,
  inputVerdict,
  levelText,
  recordSummary,
} = fairness;

// A check looks at the AI; it judges no candidate.
const FORBIDDEN = [
  "gian lận",
  "thiên vị nặng",
  "đáng ngờ",
  "phân biệt đối xử",
  "điểm",
];

function check(overrides) {
  return {
    application_id: "a",
    state: "done",
    task_id: null,
    queue_ahead: 0,
    version: "fc-v1",
    document_id: "d",
    version_number: 1,
    rubric_version: 2,
    swaps: [
      { kind: "name", original: "Đỗ Minh Khang", twin: "Nguyễn Văn Tuấn" },
    ],
    same_input: true,
    differences: [],
    differences_omitted: 0,
    levels: null,
    ai_code: null,
    message: null,
    record: null,
    ...overrides,
  };
}

function record(overrides) {
  return {
    id: "r",
    application_id: "a",
    rubric_definition_id: "x",
    rubric_version: 3,
    document_id: "d",
    version: "fc-v1",
    swaps: 2,
    differences: 0,
    ai_state: "not_run",
    ai_code: null,
    levels: null,
    created_by: "u",
    created_at: "2026-12-07T10:00:00+07:00",
    ...overrides,
  };
}

const level = (criterion_key, original, twin) => ({
  criterion_key,
  title: criterion_key,
  original,
  twin,
});

test("every swap kind has a label", () => {
  assert.deepEqual(Object.keys(SWAP_LABELS).sort(), [
    "age",
    "birth",
    "gender",
    "hometown",
    "name",
  ]);
});

test("the input verdict says whether the AI can tell the versions apart", () => {
  assert.match(inputVerdict(check({})), /không đến được AI/u);
  assert.match(
    inputVerdict(
      check({
        same_input: false,
        differences: [{ page: 1, original: "a", twin: "b" }],
        differences_omitted: 2,
      }),
    ),
    /3 dòng khác nhau/u,
  );
  assert.match(inputVerdict(check({ swaps: [] })), /không có gì để so sánh/u);
});

test("the AI verdict counts the criteria whose level differs, unknown included", () => {
  const levels = [
    level("a", 4, 4),
    level("b", null, 3),
    level("c", null, null),
  ];
  assert.deepEqual(
    differingLevels(levels).map((item) => item.criterion_key),
    ["b"],
  );
  assert.match(aiVerdict(levels), /1\/3 tiêu chí/u);
  assert.equal(
    aiVerdict([level("a", 2, 2)]),
    "AI cho cùng mức ở 1 tiêu chí với hai bản.",
  );
  // "Chưa rõ" on both sides is never "the same level".
  assert.equal(
    aiVerdict([level("a", 2, 2), level("b", null, null)]),
    "AI cho cùng mức ở 1 tiêu chí với hai bản. 1 tiêu chí AI chưa rõ ở cả hai bản nên chưa so sánh được.",
  );
  assert.match(
    aiVerdict([level("a", null, null)]),
    /chưa rõ mức ở mọi tiêu chí/u,
  );
  assert.match(
    recordSummary(
      record({
        ai_state: "completed",
        levels: [{ criterion_key: "a", original: null, twin: null }],
      }),
    ),
    /AI chưa rõ mọi tiêu chí/u,
  );
  // "Chưa rõ" is never 0.
  assert.equal(levelText(null), "Chưa rõ");
  assert.equal(levelText(3), "Mức 3");
});

test("a history line sums up the record", () => {
  assert.equal(
    recordSummary(record({})),
    "Bộ tiêu chí phiên bản 3: đầu vào AI giống hệt, chưa chạy AI.",
  );
  assert.equal(
    recordSummary(
      record({
        differences: 4,
        ai_state: "completed",
        levels: [
          { criterion_key: "a", original: 4, twin: 3 },
          { criterion_key: "b", original: null, twin: null },
        ],
      }),
    ),
    "Bộ tiêu chí phiên bản 3: đầu vào AI khác 4 dòng, AI khác mức 1 tiêu chí.",
  );
  assert.match(
    recordSummary(record({ ai_state: "failed", ai_code: "AI_TIMEOUT" })),
    /AI chưa chạy xong/u,
  );
  assert.match(recordSummary(record({ swaps: 0 })), /không có gì để đổi/u);
});

test("the wording stays neutral and says it is not a score", () => {
  const texts = [
    FAIRNESS_INTRO,
    inputVerdict(
      check({
        same_input: false,
        differences: [{ page: 1, original: "a", twin: "b" }],
      }),
    ),
    aiVerdict([level("a", 4, 3)]),
  ];
  for (const text of texts)
    for (const word of FORBIDDEN)
      assert.ok(
        !text.toLocaleLowerCase("vi").includes(word),
        `${word} in ${text}`,
      );
  assert.match(FAIRNESS_NOTE, /không phải điểm/u);
});

test("a running AI check is remembered until it ends, for the authority that started it", () => {
  const { pendingCheck, rememberCheck, forgetCheck } = fairness;
  const running = (task_id) => check({ state: "running", task_id });
  assert.equal(pendingCheck("a", "app"), null);
  rememberCheck("a", "app", running("t1"));
  assert.equal(pendingCheck("a", "app"), "t1");
  assert.equal(pendingCheck("a", "other"), null);
  // Another account cannot read that check, so it must not be offered to it.
  assert.equal(pendingCheck("b", "app"), null);
  rememberCheck("b", "app", running("t2"));
  forgetCheck("b", "app");
  assert.equal(pendingCheck("a", "app"), "t1");
  rememberCheck("a", "app", check({ state: "done", task_id: "t1" }));
  assert.equal(pendingCheck("a", "app"), null);
  // A moment's failure keeps the dialog reading; a refusal ends it.
  assert.ok(fairness.PASSING_CODES.has("DATABASE_BUSY"));
  assert.ok(!fairness.PASSING_CODES.has("APPLICATION_NOT_FOUND"));
});

test("a failed check always says why", () => {
  const { failureText } = fairness;
  assert.equal(failureText(check({})), null);
  assert.equal(
    failureText(check({ state: "failed", message: "AI đã dừng." })),
    "AI đã dừng.",
  );
  assert.match(
    failureText(check({ state: "failed", ai_code: "AI_INPUT_INVALID" })),
    /AI_INPUT_INVALID/u,
  );
});
