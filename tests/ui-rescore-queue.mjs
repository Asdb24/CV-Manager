// Mounted tests for useRunAiQueue and runBoardAi: advancing past busy rows without
// waiting for a poll, waking up after backoff, cleaning up on unmount, and binding
// board AI Idempotency-Keys to the board row's current ai_job.
import assert from "node:assert/strict";
import test from "node:test";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const hadWindow = "window" in globalThis;
if (!hadWindow) {
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
}
const { ScreeningBoardPage } = loadTsxModule(
  "apps/desktop/src/screening/board.tsx",
);
const { runBoardAi } = loadTsxModule("apps/desktop/src/screening/client.ts");
const { useRunAiQueue } = loadTsxModule(
  "apps/desktop/src/screening/rescore.tsx",
);
const { RUN_AI_BUSY_RETRY_MS, RUN_AI_RETRY_MS } = loadTsxModule(
  "apps/desktop/src/screening/orchestrator.ts",
);
if (!hadWindow) {
  delete globalThis.window;
}

function boardRow(applicationId) {
  return {
    application_id: applicationId,
    candidate_id: `cand-${applicationId}`,
    ai_job: null,
    pinned_job: null,
    document: {
      document_id: `doc-${applicationId}`,
      upload: "ready",
      extraction: "complete",
    },
  };
}

function makeBoard(applicationIds) {
  return {
    run: { id: "run-rescore-1", title: "Lượt chấm lại" },
    items: applicationIds.map(boardRow),
  };
}

function fakeSession(postHandler) {
  return {
    client: () => ({
      POST: (apiPath, options) => postHandler(apiPath, options),
    }),
  };
}

function fakeBoardSession({ getHandler, postHandler }) {
  const identity = {
    instance_id: "inst-1",
    tenant_id: "tenant-1",
    user_id: "user-1",
    session_id: "sess-1",
    role: "recruiter",
    login_name: "synthetic-staff",
    expires_at: "2099-01-01T00:00:00Z",
  };
  const ticket = { generation: 1 };
  return {
    context: {
      realmKey: "synthetic-test",
      mode: "standalone",
      origin: "http://127.0.0.1:0",
      instanceId: identity.instance_id,
    },
    identity: () => identity,
    ticket: () => ticket,
    isCurrent: (value) => value === ticket,
    clear() {},
    client: () => ({
      GET: (apiPath, options) => getHandler(apiPath, options, identity),
      POST: (apiPath, options) => postHandler(apiPath, options),
    }),
  };
}

function QueueHarness({ session, board, active, onQueued }) {
  useRunAiQueue({ session, board, active, onQueued });
  return HarnessReact.createElement("div", null, "queue");
}

test("useRunAiQueue immediately advances to the next ready row after AI_BUSY without waiting for a board reload", async () => {
  const sent = [];
  let queuedCount = 0;
  let resolveQueued;
  const queuedDone = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Timed out waiting for second row to be queued"));
    }, 2000);
    resolveQueued = () => {
      clearTimeout(timer);
      resolve();
    };
  });

  const session = fakeSession(async (_apiPath, options) => {
    const appId = options.params.path.application_id;
    sent.push(appId);
    if (appId === "app-1") {
      return {
        response: { ok: false, status: 409 },
        error: { code: "AI_BUSY", message: "Hồ sơ đang chạy lượt AI khác." },
      };
    }
    return { response: { ok: true, status: 200 }, data: {} };
  });

  const board = makeBoard(["app-1", "app-2"]);
  const view = mount(QueueHarness, {
    session,
    board,
    active: true,
    onQueued: () => {
      queuedCount += 1;
      resolveQueued();
    },
  });
  try {
    await queuedDone;
    assert.deepEqual(sent, ["app-1", "app-2"]);
    assert.equal(queuedCount, 1);
  } finally {
    view.unmount();
  }
});

test("useRunAiQueue schedules a wake-up timer when all remaining rows are parked and clears it on unmount", async () => {
  const realDateNow = Date.now;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const drain = () => new Promise((resolve) => realSetTimeout(resolve, 25));

  let fakeNow = 1_000_000;
  const scheduled = [];
  Date.now = () => fakeNow;
  globalThis.setTimeout = (fn, delay) => {
    const entry = { fn, delay, cleared: false };
    scheduled.push(entry);
    return entry;
  };
  globalThis.clearTimeout = (entry) => {
    if (entry && typeof entry === "object") entry.cleared = true;
  };

  let view;
  let view2;
  try {
    const sent = [];
    let queuedCount = 0;
    const session = fakeSession(async (_apiPath, options) => {
      const appId = options.params.path.application_id;
      sent.push(appId);
      if (sent.length === 1) {
        return {
          response: { ok: false, status: 409 },
          error: { code: "AI_BUSY", message: "Hồ sơ đang chạy lượt AI khác." },
        };
      }
      return { response: { ok: true, status: 200 }, data: {} };
    });

    // Keep the exact same board reference (simulating a hidden window where polling paused).
    const board = makeBoard(["app-1"]);
    view = mount(QueueHarness, {
      session,
      board,
      active: true,
      onQueued: () => {
        queuedCount += 1;
      },
    });
    await drain();

    assert.deepEqual(sent, ["app-1"]);
    assert.equal(queuedCount, 0);
    const activeTimers = scheduled.filter((entry) => !entry.cleared);
    assert.equal(activeTimers.length, 1);
    assert.equal(activeTimers[0].delay, RUN_AI_BUSY_RETRY_MS);

    // Advance the clock to the end of the park window and trigger the wake-up timer.
    fakeNow += RUN_AI_BUSY_RETRY_MS;
    activeTimers[0].fn();
    await drain();

    assert.deepEqual(sent, ["app-1", "app-1"]);
    assert.equal(queuedCount, 1);

    // Verify unmount cleans up a pending wake-up timer.
    scheduled.length = 0;
    const alwaysBusy = fakeSession(async () => ({
      response: { ok: false, status: 409 },
      error: { code: "AI_BUSY", message: "Hồ sơ đang chạy lượt AI khác." },
    }));
    view2 = mount(QueueHarness, {
      session: alwaysBusy,
      board: makeBoard(["app-3"]),
      active: true,
      onQueued: () => {},
    });
    await drain();
    const pendingBeforeUnmount = scheduled.filter((entry) => !entry.cleared);
    assert.equal(pendingBeforeUnmount.length, 1);
    view2.unmount();
    view2 = undefined;
    assert.equal(pendingBeforeUnmount[0].cleared, true);
  } finally {
    view?.unmount();
    view2?.unmount();
    Date.now = realDateNow;
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  }
});

test("runBoardAi binds its Idempotency-Key to the board row's ai_job and rotates on new job, refusal, or success", async () => {
  const keys = [];
  const outcomes = [
    () => Promise.reject(new Error("connection lost")),
    async () => ({ response: { ok: false, status: 503 }, error: {} }),
    async () => ({ response: { ok: false, status: 503 }, error: {} }),
    () => Promise.reject(new Error("connection lost")),
    async () => ({
      response: { ok: false, status: 409 },
      error: { code: "CONFLICT", message: "Chưa xếp hàng được." },
    }),
    async () => ({ response: { ok: true, status: 200 }, data: {} }),
    async () => ({ response: { ok: true, status: 200 }, data: {} }),
  ];
  const session = fakeSession(async (_apiPath, options) => {
    keys.push(options.params.header["Idempotency-Key"]);
    return outcomes.shift()();
  });

  const noJob = { application_id: "app-1", ai_job: null };
  const job1 = {
    application_id: "app-1",
    ai_job: { id: "job-1", state: "failed" },
  };
  const job2 = {
    application_id: "app-1",
    ai_job: { id: "job-2", state: "failed" },
  };
  const send = (row) => runBoardAi(session, "run-1", row);
  const unknownError = { name: "IntakeError", refused: false };
  const refusedError = { name: "IntakeError", refused: true };

  await assert.rejects(() => send(noJob), unknownError);
  await assert.rejects(() => send(noJob), unknownError);
  await assert.rejects(() => send(job1), unknownError);
  await assert.rejects(() => send(job1), unknownError);
  await assert.rejects(() => send(job2), refusedError);
  await send(job2);
  await send(job2);

  assert.equal(keys.length, 7);
  for (const key of keys) {
    assert.equal(typeof key, "string");
    assert.ok(key.length > 0);
  }
  assert.equal(
    keys[1],
    keys[0],
    "lost reply with unchanged ai_job: null must reuse Idempotency-Key",
  );
  assert.notEqual(
    keys[2],
    keys[1],
    "board showing new failed job must rotate Idempotency-Key",
  );
  assert.equal(
    keys[3],
    keys[2],
    "lost reply with unchanged failed job must reuse Idempotency-Key",
  );
  assert.notEqual(
    keys[4],
    keys[3],
    "board showing different failed job must rotate Idempotency-Key",
  );
  assert.notEqual(
    keys[5],
    keys[4],
    "4xx refusal must settle and rotate Idempotency-Key",
  );
  assert.notEqual(
    keys[6],
    keys[5],
    "200 success must settle and rotate Idempotency-Key",
  );
});

test("useRunAiQueue reuses Idempotency-Key after a 503 while ai_job is unchanged, then rotates once the board shows a failed job", async () => {
  const realDateNow = Date.now;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const drain = () => new Promise((resolve) => realSetTimeout(resolve, 25));

  let fakeNow = 2_000_000;
  const scheduled = [];
  Date.now = () => fakeNow;
  globalThis.setTimeout = (fn, delay) => {
    const entry = { fn, delay, cleared: false };
    scheduled.push(entry);
    return entry;
  };
  globalThis.clearTimeout = (entry) => {
    if (entry && typeof entry === "object") entry.cleared = true;
  };

  let view;
  try {
    const sent = [];
    const session = fakeSession(async (_apiPath, options) => {
      sent.push({
        appId: options.params.path.application_id,
        key: options.params.header["Idempotency-Key"],
      });
      if (sent.length <= 2) {
        return { response: { ok: false, status: 503 }, error: {} };
      }
      return { response: { ok: true, status: 200 }, data: {} };
    });

    const board = makeBoard(["app-1"]);
    view = mount(QueueHarness, {
      session,
      board,
      active: true,
      onQueued: () => {},
    });
    await drain();

    assert.equal(sent.length, 1);
    const activeTimers = scheduled.filter((entry) => !entry.cleared);
    assert.equal(activeTimers.length, 1);
    assert.equal(activeTimers[0].delay, RUN_AI_RETRY_MS[0]);

    // Retry while the board row still shows ai_job: null -> exact same key.
    fakeNow += RUN_AI_RETRY_MS[0];
    activeTimers[0].fn();
    await drain();

    assert.equal(sent.length, 2);
    assert.equal(sent[1].key, sent[0].key);

    // Server actually stored job-1 from the lost-reply request and job-1 failed.
    const failedRow = {
      ...boardRow("app-1"),
      ai_job: { id: "job-1", state: "failed" },
    };
    view.rerender({
      session,
      board: { ...board, items: [failedRow] },
      active: true,
      onQueued: () => {},
    });
    await drain();

    // Clicking "Chạy lại AI" on the updated row sends a new Idempotency-Key.
    await runBoardAi(session, board.run.id, failedRow);
    assert.equal(sent.length, 3);
    assert.notEqual(sent[2].key, sent[0].key);
  } finally {
    view?.unmount();
    Date.now = realDateNow;
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  }
});

test("ScreeningBoardPage resends the same Idempotency-Key after a lost reply, then rotates once the board shows a failed job", async () => {
  let currentJob = null;
  const sentKeys = [];
  const postOutcomes = [
    () => Promise.reject(new Error("connection lost")),
    async () => ({ response: { ok: false, status: 503 }, error: {} }),
    async () => ({ response: { ok: false, status: 503 }, error: {} }),
    async () => ({ response: { ok: true, status: 200 }, data: {} }),
    async () => ({ response: { ok: true, status: 200 }, data: {} }),
  ];
  const makeFullBoard = () => ({
    run: {
      id: "run-1",
      company_id: "comp-1",
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      title: "Lô kiểm thử",
      rubric_version: 1,
      created_at: "2026-12-10T08:00:00Z",
      source: null,
    },
    items: [
      {
        application_id: "app-1",
        candidate_id: "cand-1",
        candidate_name: "Nguyễn Văn Mẫu",
        added_at: "2026-12-10T08:00:00Z",
        stage: "received",
        integrity: { count: 0, codes: [] },
        rubric_version: 1,
        rubric_matches_run: true,
        document: {
          upload: "ready",
          document_id: "doc-1",
          extraction: "complete",
        },
        confirmed: null,
        confirmed_elsewhere: null,
        ai_job: currentJob,
        pinned_job: null,
        ai_proposal: null,
        ai_estimate: null,
        ai_partial_estimate: null,
        ai_coverage: null,
      },
    ],
    partial_rule: { min_weight_percent: 60, min_known: 2 },
    ai_median_ms: null,
    newer_rubric: null,
  });

  const session = fakeBoardSession({
    getHandler: async (apiPath, _options, identity) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity,
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      }
      if (apiPath === "/staff/v1/screening-runs/{run_id}/board") {
        return { response: { ok: true, status: 200 }, data: makeFullBoard() };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    postHandler: async (_apiPath, options) => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      sentKeys.push(options.params.header["Idempotency-Key"]);
      return postOutcomes.shift()();
    },
  });

  const visibilityListeners = new Set();
  const prevDocument = globalThis.document;
  globalThis.document = {
    hidden: false,
    activeElement: null,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.delete(fn);
    },
    documentElement: {
      dataset: {},
      style: { colorScheme: "" },
      classList: {
        add() {},
        remove() {},
        contains: () => false,
        toggle: () => false,
      },
    },
  };

  const view = mount(ScreeningBoardPage, {
    session,
    runId: "run-1",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
  });
  const findBtn = (label) =>
    view.find((n) => n.type === "button" && n.text() === label);
  const click = async (label, expectedCount) => {
    const btn = findBtn(label);
    assert.ok(btn);
    btn.props.onClick();
    await view.waitFor(() => {
      const current = findBtn(label);
      return (
        sentKeys.length === expectedCount &&
        current !== null &&
        !current.props.disabled
      );
    });
  };

  try {
    const runLabel = "Chạy AI theo bộ tiêu chí này";
    const rerunLabel = "Chạy lại AI";
    await view.waitFor(() => findBtn(runLabel) !== null);

    await click(runLabel, 1);
    await click(runLabel, 2);
    assert.equal(
      sentKeys[1],
      sentKeys[0],
      "retrying with unchanged ai_job: null must reuse Idempotency-Key",
    );

    // Server had stored job-1 from the lost-reply request and job-1 later failed.
    currentJob = {
      id: "job-1",
      state: "failed",
      created_at: "2026-12-10T08:00:00Z",
      started_at: "2026-12-10T08:00:00Z",
      finished_at: "2026-12-10T08:01:00Z",
      step: null,
      step_started_at: null,
      error_code: "AI_TIMEOUT",
      source_document_id: "doc-1",
    };
    for (const listener of visibilityListeners) listener();
    await view.waitFor(() => findBtn(rerunLabel) !== null);

    await click(rerunLabel, 3);
    assert.notEqual(
      sentKeys[2],
      sentKeys[0],
      "clicking Chạy lại AI after job-1 fails must rotate Idempotency-Key",
    );

    await click(rerunLabel, 4);
    assert.equal(
      sentKeys[3],
      sentKeys[2],
      "retrying with unchanged failed job-1 must reuse Idempotency-Key",
    );

    await click(rerunLabel, 5);
    assert.notEqual(
      sentKeys[4],
      sentKeys[3],
      "successful 200 reply must settle and rotate Idempotency-Key",
    );
  } finally {
    view.unmount();
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});
