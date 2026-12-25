import assert from "node:assert/strict";
import test from "node:test";
import * as fairness from "../apps/desktop/src/applications/fairness.ts";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

const {
  FAIRNESS_INTRO,
  FAIRNESS_NOTE,
  SWAP_LABELS,
  aiVerdict,
  differingLevels,
  hasComparison,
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
  assert.match(FAIRNESS_INTRO, /không ảnh hưởng điểm/iu);
  const texts = [
    FAIRNESS_INTRO.replace(/không ảnh hưởng điểm/iu, ""),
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

const { FairnessCheckButton } = loadTsxModule(
  "apps/desktop/src/applications/review/fairness-dialog.tsx",
);
const harnessFairness = loadTsxModule(
  "apps/desktop/src/applications/fairness.ts",
);
const { staffAuthorityKey } = loadTsxModule(
  "packages/api-client/src/company.ts",
);

const CHECK_TASK_PATH =
  "/staff/v1/applications/{application_id}/fairness-checks/{task_id}";
const CHECK_LIST_PATH =
  "/staff/v1/applications/{application_id}/fairness-checks";

function fairnessSession(expectedTaskId, checkReply) {
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "synthetic-staff",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
  };
  return {
    context: {
      instanceId: identity.instance_id,
      realmKey: "synthetic-fairness-view",
      mode: "standalone",
      origin: "http://127.0.0.1:1",
      timeoutMs: 1000,
    },
    identity: () => identity,
    ticket: () => ({ generation: 1, instanceId: identity.instance_id }),
    client: () => ({
      GET: async (apiPath, options) => {
        if (
          apiPath === CHECK_TASK_PATH &&
          options.params.path.application_id === checkReply.application_id &&
          options.params.path.task_id === expectedTaskId
        ) {
          return {
            response: { ok: true, status: 200 },
            data: checkReply,
          };
        }
        if (apiPath === CHECK_LIST_PATH) {
          return {
            response: { ok: true, status: 200 },
            data: { application_id: checkReply.application_id, checks: [] },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    }),
  };
}

test("hasComparison is false when no CV or rubric version was compared", () => {
  assert.equal(hasComparison(check({})), true);
  const interrupted = check({
    state: "failed",
    document_id: null,
    version_number: null,
    rubric_version: null,
    swaps: [],
    same_input: true,
    message: "Lượt chạy AI bị gián đoạn trước khi xong.",
  });
  assert.equal(hasComparison(interrupted), false);
  assert.equal(hasComparison(check({ document_id: null })), false);
  assert.equal(hasComparison(check({ version_number: null })), false);
  assert.equal(hasComparison(check({ rubric_version: null })), false);
});

test("FairnessCheckButton shows only the failure reason when a restarted AI run has no comparison", async () => {
  const appId = "app-restarted";
  const failureMessage =
    "Lượt chạy AI bị gián đoạn do máy chủ vừa khởi động lại.";
  const failedWithoutComparison = check({
    application_id: appId,
    state: "failed",
    document_id: null,
    version_number: null,
    rubric_version: null,
    swaps: [],
    same_input: true,
    differences: [],
    levels: null,
    ai_code: "AI_INTERRUPTED",
    message: failureMessage,
  });
  const session = fairnessSession("task-lost", failedWithoutComparison);
  const authority = staffAuthorityKey(session);
  const pending = check({
    application_id: appId,
    state: "running",
    task_id: "task-lost",
  });
  harnessFairness.rememberCheck(authority, appId, pending);
  const view = mount(FairnessCheckButton, {
    session,
    applicationId: appId,
    canWrite: true,
  });
  try {
    const trigger = view.find(
      (n) => n.type === "button" && n.text().includes("Kiểm tra công bằng"),
    );
    assert.ok(trigger);
    trigger.props.onClick();
    await view.waitFor(() => view.find((n) => n.props.role === "alert"));
    const alert = view.find((n) => n.props.role === "alert");
    assert.ok(alert);
    assert.ok(alert.text().includes(failureMessage));
    const text = view.text();
    assert.equal(text.includes("CV phiên bản"), false);
    assert.equal(text.includes("bộ tiêu chí phiên bản"), false);
    assert.equal(text.includes("không có họ tên"), false);
    const verdict = view.find((n) => "data-same" in n.props);
    assert.equal(verdict, null);
    assert.equal(harnessFairness.pendingCheck(authority, appId), null);
  } finally {
    harnessFairness.forgetCheck(authority, appId);
    view.unmount();
  }
});

test("FairnessCheckButton keeps the input comparison alongside the failure reason when comparison data exists", async () => {
  const appId = "app-ai-timeout";
  const failureMessage = "AI quá thời gian.";
  const failedWithComparison = check({
    application_id: appId,
    state: "failed",
    document_id: "d",
    version_number: 1,
    rubric_version: 2,
    swaps: [
      { kind: "name", original: "Đỗ Minh Khang", twin: "Nguyễn Văn Tuấn" },
    ],
    same_input: true,
    differences: [],
    levels: null,
    ai_code: "AI_TIMEOUT",
    message: failureMessage,
  });
  const session = fairnessSession("task-timeout", failedWithComparison);
  const authority = staffAuthorityKey(session);
  const pending = check({
    application_id: appId,
    state: "running",
    task_id: "task-timeout",
  });
  harnessFairness.rememberCheck(authority, appId, pending);
  const view = mount(FairnessCheckButton, {
    session,
    applicationId: appId,
    canWrite: true,
  });
  try {
    const trigger = view.find(
      (n) => n.type === "button" && n.text().includes("Kiểm tra công bằng"),
    );
    assert.ok(trigger);
    trigger.props.onClick();
    await view.waitFor(() => view.find((n) => n.props.role === "alert"));
    const text = view.text();
    assert.ok(text.includes("CV phiên bản 1 · bộ tiêu chí phiên bản 2"));
    assert.ok(text.includes(inputVerdict(failedWithComparison)));
    const verdict = view.find((n) => "data-same" in n.props);
    assert.ok(verdict);
    assert.equal(verdict.props["data-same"], true);
    const alert = view.find((n) => n.props.role === "alert");
    assert.ok(alert);
    assert.ok(alert.text().includes(failureMessage));
  } finally {
    harnessFairness.forgetCheck(authority, appId);
    view.unmount();
  }
});

test("N3: FairnessCheckButton starts with one Kiểm tra button, reveals AI test only after comparison, and uses plain Vietnamese labels", async () => {
  const appId = "app-n3-fairness";
  const posts = [];
  let nextReply = check({
    application_id: appId,
    same_input: false,
    differences: [
      {
        page: 1,
        original: "Quê quán: Hà Nội",
        twin: "Quê quán: Đà Nẵng",
      },
    ],
  });
  const base = fairnessSession("unused", nextReply);
  const session = {
    ...base,
    client: () => ({
      GET: base.client().GET,
      POST: async (apiPath, options) => {
        if (apiPath === CHECK_LIST_PATH) {
          posts.push(options?.body);
          return {
            response: { ok: true, status: 200 },
            data: nextReply,
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    }),
  };

  const view = mount(FairnessCheckButton, {
    session,
    applicationId: appId,
    canWrite: true,
  });
  const aiButton = () =>
    view.find(
      (n) =>
        n.type === "button" &&
        n.text().includes("Cho AI chấm thử cả hai bản (mất vài phút)"),
    );
  const checkButton = () =>
    view.find((n) => n.type === "button" && n.text().trim() === "Kiểm tra");
  try {
    view
      .find(
        (n) => n.type === "button" && n.text().includes("Kiểm tra công bằng"),
      )
      .props.onClick();
    await view.flush();

    // Initially only one primary action button ("Kiểm tra"); AI run button is hidden.
    assert.ok(checkButton());
    assert.equal(aiButton(), null);

    // Click "Kiểm tra" -> POST { run_ai: false } -> shows comparison table & reveals AI button.
    checkButton().props.onClick();
    await view.waitFor(() => aiButton() !== null);
    assert.deepEqual(posts, [{ run_ai: false }]);
    assert.ok(view.text().includes("Bản đã đổi thông tin cá nhân"));
    assert.equal(view.text().includes("Bản sinh đôi"), false);

    // Click AI button -> POST { run_ai: true } -> renders AI comparison table with updated header.
    nextReply = check({
      application_id: appId,
      same_input: true,
      differences: [],
      levels: [level("python", 4, 3)],
    });
    aiButton().props.onClick();
    await view.waitFor(() =>
      view.text().includes("Mức AI đề xuất cho từng tiêu chí"),
    );
    assert.deepEqual(posts, [{ run_ai: false }, { run_ai: true }]);
    assert.ok(view.text().includes("Bản đã đổi thông tin cá nhân"));
    assert.equal(view.text().includes("Bản sinh đôi"), false);

    // Unavailable CV notice points staff to "tab Thông tin trong CV" and hides AI button.
    nextReply = check({
      application_id: appId,
      state: "unavailable",
      document_id: null,
      version_number: null,
      rubric_version: null,
      swaps: [],
    });
    checkButton().props.onClick();
    await view.waitFor(() => view.text().includes("tab Thông tin trong CV"));
    assert.equal(aiButton(), null);
  } finally {
    view.unmount();
  }
});
