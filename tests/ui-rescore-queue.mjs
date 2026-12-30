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
const { MemorySessionState } = loadTsxModule(
  "packages/api-client/src/session.ts",
);
const { ScreeningBoardPage } = loadTsxModule(
  "apps/desktop/src/screening/board.tsx",
);
const { runBoardAi } = loadTsxModule("apps/desktop/src/screening/client.ts");
const { intakePorts } = loadTsxModule(
  "apps/desktop/src/screening/intake-ports.ts",
);
const { CV_READ_FAILED, useRunAiQueue } = loadTsxModule(
  "apps/desktop/src/screening/rescore.tsx",
);
const { READ_CV_BUSY_RETRY_MS, RUN_AI_BUSY_RETRY_MS, RUN_AI_RETRY_MS } =
  loadTsxModule("apps/desktop/src/screening/orchestrator.ts");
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

function fakeBoardSession({ getHandler, postHandler }) {
  const listeners = new Set();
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
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    clear() {
      for (const listener of listeners) listener();
    },
    client: () => ({
      GET: (apiPath, options) => getHandler(apiPath, options, identity),
      POST: (apiPath, options) => postHandler(apiPath, options),
    }),
  };
}

function fakeSession(postHandler) {
  return fakeBoardSession({
    getHandler: async () => ({
      response: { ok: false, status: 404 },
      error: {},
    }),
    postHandler,
  });
}

const WHOLE_RUN = { all: true, asked: new Map() };

function QueueHarness({
  session,
  board,
  active,
  scope = WHOLE_RUN,
  working = null,
  onQueued,
}) {
  useRunAiQueue({ session, board, active, scope, working, onQueued });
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
  const realPerformanceNow = performance.now;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const drain = () => new Promise((resolve) => realSetTimeout(resolve, 25));

  let fakeNow = 1_000_000;
  const scheduled = [];
  performance.now = () => fakeNow;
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
    performance.now = realPerformanceNow;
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
  const realPerformanceNow = performance.now;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const drain = () => new Promise((resolve) => realSetTimeout(resolve, 25));

  let fakeNow = 2_000_000;
  const scheduled = [];
  performance.now = () => fakeNow;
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
    performance.now = realPerformanceNow;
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
    ai_ms_per_cv: null,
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
    const runLabel = "Chạy AI";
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

function fullBoardRow({
  applicationId,
  candidateId,
  candidateName,
  documentId,
  extraction,
  aiJob = null,
}) {
  return {
    application_id: applicationId,
    candidate_id: candidateId,
    candidate_name: candidateName,
    added_at: "2026-12-10T08:00:00Z",
    stage: "received",
    integrity: { count: 0, codes: [] },
    rubric_version: 2,
    rubric_matches_run: true,
    document: {
      upload: "ready",
      document_id: documentId,
      extraction,
    },
    confirmed: null,
    confirmed_elsewhere: null,
    ai_job: aiJob,
    pinned_job: null,
    ai_proposal: null,
    ai_estimate: null,
    ai_partial_estimate: null,
    ai_coverage: null,
  };
}

function makeBoardDocument() {
  return {
    hidden: false,
    activeElement: null,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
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
}

test("one press sends every CV the AI has not read, reading a CV first where needed, and a new failure can be sent again", async () => {
  const stoppedJob = (id) => ({
    id,
    state: "failed",
    created_at: "2026-12-10T08:00:00Z",
    started_at: null,
    finished_at: "2026-12-10T08:30:00Z",
    error_code: "AI_INTERRUPTED",
  });
  const rows = {
    "app-stopped": fullBoardRow({
      applicationId: "app-stopped",
      candidateId: "cand-stopped",
      candidateName: "Nguyễn Văn Dừng",
      documentId: "doc-stopped",
      extraction: "complete",
      aiJob: stoppedJob("job-before"),
    }),
    "app-new": fullBoardRow({
      applicationId: "app-new",
      candidateId: "cand-new",
      candidateName: "Trần Thị Mới",
      documentId: "doc-new",
      extraction: "complete",
    }),
    "app-unread": fullBoardRow({
      applicationId: "app-unread",
      candidateId: "cand-unread",
      candidateName: "Lê Văn Chưa Đọc",
      documentId: "doc-unread",
      extraction: "pending",
    }),
  };
  const requests = [];
  const session = fakeBoardSession({
    getHandler: async (apiPath, _options, identity) => {
      const data =
        apiPath === "/staff/v1/access"
          ? { identity, permissions: ["candidate.read", "candidate.write"] }
          : apiPath === "/staff/v1/screening-runs/{run_id}/board"
            ? {
                run: {
                  id: "run-1",
                  company_id: "comp-1",
                  position_id: "pos-1",
                  position_title: "Kỹ sư Backend",
                  title: "Lô kiểm thử",
                  rubric_version: 2,
                  created_at: "2026-12-10T08:00:00Z",
                  source: null,
                },
                items: Object.values(rows),
                partial_rule: { min_weight_percent: 60, min_known: 2 },
                ai_ms_per_cv: null,
                newer_rubric: null,
              }
            : apiPath === "/staff/v1/candidates/{candidate_id}"
              ? { revision: 3 }
              : null;
      return data
        ? { response: { ok: true, status: 200 }, data }
        : { response: { ok: false, status: 404 }, error: {} };
    },
    postHandler: async (apiPath, options) => {
      const path = options.params.path;
      if (apiPath.endsWith("/extraction")) {
        requests.push(`read ${path.document_id}`);
        const row = rows["app-unread"];
        rows["app-unread"] = {
          ...row,
          document: { ...row.document, extraction: "complete" },
        };
        return {
          response: { ok: true, status: 200 },
          data: { state: "complete" },
        };
      }
      requests.push(`ai ${path.application_id}`);
      // The AI fails every CV this time: no row may be sent again by itself.
      rows[path.application_id] = {
        ...rows[path.application_id],
        ai_job: stoppedJob(`job-after-${String(requests.length)}`),
      };
      return { response: { ok: true, status: 200 }, data: {} };
    },
  });

  const prevDocument = globalThis.document;
  globalThis.document = makeBoardDocument();
  const view = mount(ScreeningBoardPage, {
    session,
    runId: "run-1",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
  });
  const all = () =>
    view.find(
      (n) => n.type === "button" && n.text().trim() === "Chạy AI cho 3 hồ sơ",
    );
  try {
    await view.waitFor(() => all() !== null);
    assert.deepEqual(requests, [], "nothing is sent before staff press");
    all().props.onClick();
    await view.waitFor(() => requests.length === 4 && all() !== null);
    assert.deepEqual(requests, [
      "ai app-stopped",
      "ai app-new",
      "read doc-unread",
      "ai app-unread",
    ]);
    await new Promise((resolve) => setTimeout(resolve, 25));
    await view.flush();
    assert.equal(requests.length, 4, "a new failure waits for staff");

    all().props.onClick();
    await view.waitFor(() => requests.length === 7 && all() !== null);
    assert.deepEqual(requests.slice(4).sort(), [
      "ai app-new",
      "ai app-stopped",
      "ai app-unread",
    ]);
  } finally {
    view.unmount();
    globalThis.document = prevDocument;
  }
});

test("ScreeningBoardPage reads a failed CV immediately with feedback while the rescore AI queue stays paused", async () => {
  let row2Extraction = "failed";
  let rescoreBoardLoads = 0;
  const aiRequests = [];
  const extractionRequests = [];
  let extractionTimer;
  let markExtractionArrived;
  const extractionArrived = new Promise((resolve, reject) => {
    extractionTimer = setTimeout(() => {
      reject(new Error("Timed out waiting for CV extraction request"));
    }, 2000);
    markExtractionArrived = () => {
      clearTimeout(extractionTimer);
      resolve();
    };
  });
  let releaseExtraction;
  const extractionGate = new Promise((resolve) => {
    releaseExtraction = resolve;
  });

  const makeRescoreBoard = () => ({
    run: {
      id: "run-rescore-2",
      company_id: "comp-1",
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      title: "Lô kiểm thử · xếp lại theo phiên bản 2",
      rubric_version: 2,
      created_at: "2026-12-10T09:00:00Z",
      source: {
        id: "run-source-1",
        title: "Lô kiểm thử",
        rubric_version: 1,
      },
    },
    items: [
      fullBoardRow({
        applicationId: "app-1",
        candidateId: "cand-1",
        candidateName: "Nguyễn Văn Một",
        documentId: "doc-1",
        extraction: "complete",
      }),
      fullBoardRow({
        applicationId: "app-2",
        candidateId: "cand-2",
        candidateName: "Trần Thị Hai",
        documentId: "doc-2",
        extraction: row2Extraction,
      }),
    ],
    partial_rule: { min_weight_percent: 60, min_known: 2 },
    ai_ms_per_cv: null,
    newer_rubric: null,
  });

  const makeSourceBoard = () => ({
    run: {
      id: "run-source-1",
      company_id: "comp-1",
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      title: "Lô kiểm thử",
      rubric_version: 1,
      created_at: "2026-12-10T08:00:00Z",
      source: null,
    },
    items: [],
    partial_rule: { min_weight_percent: 60, min_known: 2 },
    ai_ms_per_cv: null,
    newer_rubric: null,
  });

  const session = fakeBoardSession({
    getHandler: async (apiPath, options, identity) => {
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
        if (options.params.path.run_id === "run-rescore-2") {
          rescoreBoardLoads += 1;
          return {
            response: { ok: true, status: 200 },
            data: makeRescoreBoard(),
          };
        }
        if (options.params.path.run_id === "run-source-1") {
          return {
            response: { ok: true, status: 200 },
            data: makeSourceBoard(),
          };
        }
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: { id: options.params.path.candidate_id, revision: 3 },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    postHandler: async (apiPath, options) => {
      if (
        apiPath ===
        "/staff/v1/screening-runs/{run_id}/items/{application_id}/ai-assessments"
      ) {
        aiRequests.push(options.params.path.application_id);
        return {
          response: { ok: false, status: 409 },
          error: {
            code: "AI_UNAVAILABLE",
            message: "Dịch vụ AI hiện chưa sẵn sàng.",
          },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
      ) {
        extractionRequests.push({
          candidateId: options.params.path.candidate_id,
          documentId: options.params.path.document_id,
          revision: options.params.query.revision,
        });
        markExtractionArrived();
        await extractionGate;
        row2Extraction = "complete";
        return {
          response: { ok: true, status: 200 },
          data: { state: "complete" },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const prevDocument = globalThis.document;
  globalThis.document = makeBoardDocument();
  const view = mount(ScreeningBoardPage, {
    session,
    runId: "run-rescore-2",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
  });
  const findReadBtn = () =>
    view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Đọc lại CV của Trần Thị Hai",
    );
  const hasStatus = (snippet) => {
    const nodes = view.findAll((n) => n.props.role === "status");
    return nodes.some((n) => n.text().includes(snippet));
  };
  const pauseText =
    "Tạm dừng gửi hồ sơ cho AI của lượt này: Dịch vụ AI hiện chưa sẵn sàng.";

  try {
    await view.waitFor(
      () => view.text().includes(pauseText) && findReadBtn() !== null,
    );
    assert.deepEqual(aiRequests, ["app-1"]);
    assert.equal(extractionRequests.length, 0);
    const loadsBeforeClick = rescoreBoardLoads;

    const readBtn = findReadBtn();
    assert.ok(readBtn);
    assert.equal(readBtn.text(), "Đọc lại CV");
    readBtn.props.onClick();

    await extractionArrived;
    await view.flush();
    assert.equal(findReadBtn()?.text(), "Đang đọc…");
    assert.equal(findReadBtn()?.props.disabled, true);
    assert.ok(hasStatus("Đang đọc CV của Trần Thị Hai"));

    releaseExtraction();
    await view.waitFor(
      () => rescoreBoardLoads > loadsBeforeClick && findReadBtn() === null,
    );
    await new Promise((resolve) => setTimeout(resolve, 25));
    await view.flush();

    assert.deepEqual(extractionRequests, [
      { candidateId: "cand-2", documentId: "doc-2", revision: 3 },
    ]);
    assert.ok(
      hasStatus("Đã đọc CV của Trần Thị Hai"),
      "status line must report successful CV reading",
    );
    assert.equal(rescoreBoardLoads, loadsBeforeClick + 1);
    assert.ok(
      view.text().includes(pauseText),
      "AI queue pause notice must stay visible after manual CV reading",
    );
    assert.deepEqual(
      aiRequests,
      ["app-1"],
      "manual CV reading must not unpause the queue or send more AI requests",
    );
  } finally {
    clearTimeout(extractionTimer);
    releaseExtraction();
    view.unmount();
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test("ScreeningBoardPage clears a set-aside CV failure on manual Đọc lại CV without duplicate extraction and queues AI once", async () => {
  let rowExtraction = "pending";
  let rowAiJob = null;
  const aiRequests = [];
  const extractionRequests = [];

  const makeRescoreBoard = () => ({
    run: {
      id: "run-rescore-3",
      company_id: "comp-1",
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      title: "Lô kiểm thử · xếp lại theo phiên bản 2",
      rubric_version: 2,
      created_at: "2026-12-10T09:00:00Z",
      source: {
        id: "run-source-2",
        title: "Lô kiểm thử",
        rubric_version: 1,
      },
    },
    items: [
      fullBoardRow({
        applicationId: "app-2",
        candidateId: "cand-2",
        candidateName: "Trần Thị Hai",
        documentId: "doc-2",
        extraction: rowExtraction,
        aiJob: rowAiJob,
      }),
    ],
    partial_rule: { min_weight_percent: 60, min_known: 2 },
    ai_ms_per_cv: null,
    newer_rubric: null,
  });

  const makeSourceBoard = () => ({
    run: {
      id: "run-source-2",
      company_id: "comp-1",
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      title: "Lô kiểm thử",
      rubric_version: 1,
      created_at: "2026-12-10T08:00:00Z",
      source: null,
    },
    items: [],
    partial_rule: { min_weight_percent: 60, min_known: 2 },
    ai_ms_per_cv: null,
    newer_rubric: null,
  });

  const session = fakeBoardSession({
    getHandler: async (apiPath, options, identity) => {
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
        if (options.params.path.run_id === "run-rescore-3") {
          return {
            response: { ok: true, status: 200 },
            data: makeRescoreBoard(),
          };
        }
        if (options.params.path.run_id === "run-source-2") {
          return {
            response: { ok: true, status: 200 },
            data: makeSourceBoard(),
          };
        }
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}") {
        return {
          response: { ok: true, status: 200 },
          data: { id: options.params.path.candidate_id, revision: 4 },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    postHandler: async (apiPath, options) => {
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
      ) {
        extractionRequests.push({
          candidateId: options.params.path.candidate_id,
          documentId: options.params.path.document_id,
          revision: options.params.query.revision,
        });
        if (extractionRequests.length === 1) {
          return {
            response: { ok: false, status: 409 },
            error: {
              code: "PDF_CORRUPT",
              message: "Tệp PDF lỗi.",
            },
          };
        }
        rowExtraction = "complete";
        return {
          response: { ok: true, status: 200 },
          data: { state: "complete" },
        };
      }
      if (
        apiPath ===
        "/staff/v1/screening-runs/{run_id}/items/{application_id}/ai-assessments"
      ) {
        aiRequests.push(options.params.path.application_id);
        rowAiJob = {
          id: "job-2",
          state: "queued",
          created_at: "2026-12-10T09:05:00Z",
          started_at: null,
          finished_at: null,
          step: null,
          step_started_at: null,
          error_code: null,
          source_document_id: "doc-2",
        };
        return { response: { ok: true, status: 200 }, data: {} };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const prevDocument = globalThis.document;
  globalThis.document = makeBoardDocument();
  const view = mount(ScreeningBoardPage, {
    session,
    runId: "run-rescore-3",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
  });
  const findReadBtn = () =>
    view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Đọc lại CV của Trần Thị Hai",
    );
  const hasStatus = (snippet) => {
    const nodes = view.findAll((n) => n.props.role === "status");
    return nodes.some((n) => n.text().includes(snippet));
  };

  try {
    await view.waitFor(
      () =>
        view.text().includes("Chưa gửi được cho AI: Tệp PDF lỗi.") &&
        findReadBtn() !== null,
    );
    assert.equal(extractionRequests.length, 1);
    assert.equal(aiRequests.length, 0);

    const readBtn = findReadBtn();
    assert.ok(readBtn);
    readBtn.props.onClick();

    await view.waitFor(() => view.text().includes("Chờ AI đọc"));
    await new Promise((resolve) => setTimeout(resolve, 25));
    await view.flush();

    assert.deepEqual(extractionRequests, [
      { candidateId: "cand-2", documentId: "doc-2", revision: 4 },
      { candidateId: "cand-2", documentId: "doc-2", revision: 4 },
    ]);
    assert.deepEqual(aiRequests, ["app-2"]);
    assert.ok(
      hasStatus("Đã đọc CV của Trần Thị Hai"),
      "status line must report successful CV reading",
    );
    assert.equal(
      view.text().includes("Chưa gửi được cho AI"),
      false,
      "cleared row failure must disappear after manual CV reading succeeds",
    );
  } finally {
    view.unmount();
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test("ScreeningBoardPage records a row failure, clears queueBusy, and returns polling to idle when readCv returns failed or pending, and only calls noteRead on real read success", async () => {
  const realSetTimeout = globalThis.setTimeout;
  const pollDelays = [];
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay >= 5000) pollDelays.push(delay);
    return realSetTimeout(fn, delay, ...args);
  };

  const visibilityListeners = new Set();
  const prevDocument = globalThis.document;
  globalThis.document = {
    ...makeBoardDocument(),
    addEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.delete(fn);
    },
  };

  const completedJob = (id, docId) => ({
    id,
    state: "completed",
    created_at: "2026-12-10T08:00:00Z",
    started_at: "2026-12-10T08:00:00Z",
    finished_at: "2026-12-10T08:01:00Z",
    step: null,
    step_started_at: null,
    error_code: null,
    source_document_id: docId,
  });

  let viewFailed;
  let viewPending;
  try {
    // Part 1: readCv returns HTTP 200 { state: "failed" } during "Chạy AI cho 2 hồ sơ".
    let loads1 = 0;
    let row2Job = null;
    const sessionFailed = fakeBoardSession({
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
          loads1 += 1;
          return {
            response: { ok: true, status: 200 },
            data: {
              run: {
                id: "run-read-failed",
                company_id: "comp-1",
                position_id: "pos-1",
                position_title: "Kỹ sư Backend",
                title: "Lô lỗi đọc CV",
                rubric_version: 2,
                created_at: "2026-12-10T08:00:00Z",
                source: null,
              },
              items: [
                fullBoardRow({
                  applicationId: "app-f1",
                  candidateId: "cand-f1",
                  candidateName: "Nguyễn Văn Lỗi",
                  documentId: "doc-f1",
                  extraction: "failed",
                }),
                fullBoardRow({
                  applicationId: "app-f2",
                  candidateId: "cand-f2",
                  candidateName: "Trần Thị Đủ",
                  documentId: "doc-f2",
                  extraction: "complete",
                  aiJob: row2Job,
                }),
              ],
              partial_rule: { min_weight_percent: 60, min_known: 2 },
              ai_ms_per_cv: null,
              newer_rubric: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          return {
            response: { ok: true, status: 200 },
            data: { id: "cand-f1", revision: 2 },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      postHandler: async (apiPath) => {
        if (apiPath.endsWith("/ai-assessments")) {
          row2Job = completedJob("job-f2", "doc-f2");
          return { response: { ok: true, status: 200 }, data: {} };
        }
        if (apiPath.endsWith("/extraction")) {
          return {
            response: { ok: true, status: 200 },
            data: { state: "failed" },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    viewFailed = mount(ScreeningBoardPage, {
      session: sessionFailed,
      runId: "run-read-failed",
      blocked: false,
      pollMs: 5000,
      aiQueueOrder: "arrival",
    });
    const ask2Btn = () =>
      viewFailed.find(
        (n) => n.type === "button" && n.text().trim() === "Chạy AI cho 2 hồ sơ",
      );
    await viewFailed.waitFor(() => ask2Btn() !== null);
    ask2Btn().props.onClick();
    await viewFailed.flush();
    await viewFailed.waitFor(() =>
      viewFailed.text().includes(`Chưa gửi được cho AI: ${CV_READ_FAILED}`),
    );
    assert.equal(
      /Đang đọc lại \d+ CV trước khi gửi AI/u.test(viewFailed.text()),
      false,
    );

    await new Promise((resolve) => realSetTimeout(resolve, 15));
    await viewFailed.flush();
    const loadsBeforeIdle = loads1;
    pollDelays.length = 0;
    for (const fn of visibilityListeners) fn();
    await viewFailed.waitFor(
      () => loads1 > loadsBeforeIdle && pollDelays.length > 0,
    );
    assert.ok(
      pollDelays.at(-1) >= 30_000,
      "board polling must return to idle once failed CV moves to failures",
    );
    assert.equal(
      /Đang đọc lại \d+ CV trước khi gửi AI/u.test(viewFailed.text()),
      false,
    );
    viewFailed.unmount();
    viewFailed = undefined;

    // Part 2: readCv returns HTTP 200 { state: "pending" } in queue, and manual Đọc lại CV only calls noteRead on complete/partial.
    let loads2 = 0;
    let p1Extraction = "pending";
    let p1Job = null;
    let p2Job = null;
    let nextExtractState = "pending";
    let extractCalls = 0;
    const aiCalls = [];

    const sessionPending = fakeBoardSession({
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
          loads2 += 1;
          return {
            response: { ok: true, status: 200 },
            data: {
              run: {
                id: "run-read-pending",
                company_id: "comp-1",
                position_id: "pos-1",
                position_title: "Kỹ sư Backend",
                title: "Lô chờ đọc CV",
                rubric_version: 2,
                created_at: "2026-12-10T08:00:00Z",
                source: null,
              },
              items: [
                fullBoardRow({
                  applicationId: "app-p1",
                  candidateId: "cand-p1",
                  candidateName: "Lê Văn Chưa Đọc",
                  documentId: "doc-p1",
                  extraction: p1Extraction,
                  aiJob: p1Job,
                }),
                fullBoardRow({
                  applicationId: "app-p2",
                  candidateId: "cand-p2",
                  candidateName: "Phạm Thị Xong",
                  documentId: "doc-p2",
                  extraction: "complete",
                  aiJob: p2Job,
                }),
              ],
              partial_rule: { min_weight_percent: 60, min_known: 2 },
              ai_ms_per_cv: null,
              newer_rubric: null,
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/{candidate_id}") {
          return {
            response: { ok: true, status: 200 },
            data: { id: "cand-p1", revision: 3 },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      postHandler: async (apiPath, options) => {
        if (apiPath.endsWith("/ai-assessments")) {
          const appId = options.params.path.application_id;
          aiCalls.push(appId);
          if (appId === "app-p2") p2Job = completedJob("job-p2", "doc-p2");
          if (appId === "app-p1") p1Job = completedJob("job-p1", "doc-p1");
          return { response: { ok: true, status: 200 }, data: {} };
        }
        if (apiPath.endsWith("/extraction")) {
          extractCalls += 1;
          if (nextExtractState === "complete") p1Extraction = "complete";
          return {
            response: { ok: true, status: 200 },
            data: { state: nextExtractState },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    viewPending = mount(ScreeningBoardPage, {
      session: sessionPending,
      runId: "run-read-pending",
      blocked: false,
      pollMs: 5000,
      aiQueueOrder: "arrival",
    });
    const ask2Pending = () =>
      viewPending.find(
        (n) => n.type === "button" && n.text().trim() === "Chạy AI cho 2 hồ sơ",
      );
    const readP1Btn = () =>
      viewPending.find(
        (n) =>
          n.type === "button" &&
          n.props["aria-label"] === "Đọc lại CV của Lê Văn Chưa Đọc",
      );

    await viewPending.waitFor(() => ask2Pending() !== null);
    ask2Pending().props.onClick();
    await viewPending.flush();
    await viewPending.waitFor(
      () =>
        viewPending
          .text()
          .includes(`Chưa gửi được cho AI: ${CV_READ_FAILED}`) &&
        readP1Btn() !== null,
    );
    assert.equal(extractCalls, 1);
    assert.equal(
      /Đang đọc lại \d+ CV trước khi gửi AI/u.test(viewPending.text()),
      false,
    );

    await new Promise((resolve) => realSetTimeout(resolve, 15));
    await viewPending.flush();
    const loadsBeforeIdle2 = loads2;
    pollDelays.length = 0;
    for (const fn of visibilityListeners) fn();
    await viewPending.waitFor(
      () => loads2 > loadsBeforeIdle2 && pollDelays.length > 0,
    );
    assert.ok(pollDelays.at(-1) >= 30_000);

    // Manual Đọc lại CV returning "failed" must NOT call noteRead or hang the queue.
    nextExtractState = "failed";
    const loadsBeforeManualFailed = loads2;
    readP1Btn().props.onClick();
    await viewPending.flush();
    await viewPending.waitFor(
      () =>
        extractCalls === 2 &&
        loads2 > loadsBeforeManualFailed &&
        readP1Btn() !== null &&
        !readP1Btn().props.disabled,
    );
    assert.equal(
      /Đang đọc lại \d+ CV trước khi gửi AI/u.test(viewPending.text()),
      false,
    );
    assert.ok(
      viewPending.text().includes(`Chưa gửi được cho AI: ${CV_READ_FAILED}`),
    );

    // Manual Đọc lại CV returning "pending" must NOT call noteRead or hang the queue.
    nextExtractState = "pending";
    const loadsBeforeManualPending = loads2;
    readP1Btn().props.onClick();
    await viewPending.flush();
    await viewPending.waitFor(
      () =>
        extractCalls === 3 &&
        loads2 > loadsBeforeManualPending &&
        readP1Btn() !== null &&
        !readP1Btn().props.disabled,
    );
    assert.equal(
      /Đang đọc lại \d+ CV trước khi gửi AI/u.test(viewPending.text()),
      false,
    );
    assert.ok(
      viewPending.text().includes(`Chưa gửi được cho AI: ${CV_READ_FAILED}`),
    );

    // Manual Đọc lại CV returning "complete" calls noteRead, clears failure, and queues AI.
    nextExtractState = "complete";
    readP1Btn().props.onClick();
    await viewPending.flush();
    await viewPending.waitFor(() => aiCalls.includes("app-p1"));
    await viewPending.flush();
    assert.equal(extractCalls, 4);
    assert.equal(viewPending.text().includes("Chưa gửi được cho AI"), false);
  } finally {
    viewFailed?.unmount();
    viewPending?.unmount();
    globalThis.setTimeout = realSetTimeout;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test("useRunAiQueue remembers AI-queued rows until the board shows ai_job across working and park-timer reruns", async () => {
  const realPerformanceNow = performance.now;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const drain = () => new Promise((resolve) => realSetTimeout(resolve, 25));

  let fakeNow = 3_000_000;
  const scheduled = [];
  performance.now = () => fakeNow;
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
    let queuedCount = 0;
    let app2BusyOnce = true;
    const session = fakeSession(async (_apiPath, options) => {
      const runId = options.params.path.run_id;
      const appId = options.params.path.application_id;
      sent.push({
        runId,
        appId,
        key: options.params.header["Idempotency-Key"],
      });
      if (appId === "app-2" && app2BusyOnce) {
        app2BusyOnce = false;
        return {
          response: { ok: false, status: 409 },
          error: { code: "AI_BUSY", message: "Hồ sơ đang chạy lượt AI khác." },
        };
      }
      return { response: { ok: true, status: 200 }, data: {} };
    });

    const staleBoard = makeBoard(["app-1", "app-2"]);
    const onQueued = () => {
      queuedCount += 1;
    };
    view = mount(QueueHarness, {
      session,
      board: staleBoard,
      active: true,
      working: null,
      onQueued,
    });
    await drain();

    assert.deepEqual(
      sent.map((item) => item.appId),
      ["app-1"],
    );
    assert.equal(queuedCount, 1);

    // Before the reloaded board arrives (app-1.ai_job is still null), staff act on
    // another row: app-1 must NOT be sent a second time; the queue moves on to app-2.
    view.rerender({
      session,
      board: staleBoard,
      active: true,
      working: "app-3",
      onQueued,
    });
    await drain();

    assert.deepEqual(
      sent.map((item) => item.appId),
      ["app-1", "app-2"],
      "remembered AI-queued row must not be re-sent while board is stale",
    );
    assert.equal(queuedCount, 1);

    // Finishing the manual action on app-3 (working -> null) still keeps app-1 suppressed.
    view.rerender({
      session,
      board: staleBoard,
      active: true,
      working: null,
      onQueued,
    });
    await drain();

    assert.deepEqual(
      sent.map((item) => item.appId),
      ["app-1", "app-2"],
    );
    const activeTimers = scheduled.filter((entry) => !entry.cleared);
    assert.equal(activeTimers.length, 1);
    assert.equal(activeTimers[0].delay, RUN_AI_BUSY_RETRY_MS);

    // Park timer wakes up on the same stale board: must retry app-2, never re-send app-1.
    fakeNow += RUN_AI_BUSY_RETRY_MS;
    activeTimers[0].fn();
    await drain();

    assert.deepEqual(
      sent.map((item) => item.appId),
      ["app-1", "app-2", "app-2"],
    );
    assert.equal(queuedCount, 2);

    // Both rows are now remembered: further working changes on the stale board send nothing.
    view.rerender({
      session,
      board: staleBoard,
      active: true,
      working: "app-3",
      onQueued,
    });
    await drain();
    view.rerender({
      session,
      board: staleBoard,
      active: true,
      working: null,
      onQueued,
    });
    await drain();
    assert.equal(sent.length, 3);

    // Reloaded board reflects ai_job for both rows -> memory is pruned.
    const reloadedBoard = {
      ...staleBoard,
      items: [
        {
          ...boardRow("app-1"),
          ai_job: { id: "job-1", state: "queued" },
        },
        {
          ...boardRow("app-2"),
          ai_job: { id: "job-2", state: "queued" },
        },
      ],
    };
    view.rerender({
      session,
      board: reloadedBoard,
      active: true,
      working: null,
      onQueued,
    });
    await drain();
    assert.equal(sent.length, 3);

    // Because reloadedBoard pruned app-1 from memory, a later board where app-1 needs AI
    // again is not permanently stuck.
    const reopenedBoard = {
      ...staleBoard,
      items: [
        boardRow("app-1"),
        {
          ...boardRow("app-2"),
          ai_job: { id: "job-2", state: "queued" },
        },
      ],
    };
    view.rerender({
      session,
      board: reopenedBoard,
      active: true,
      working: null,
      onQueued,
    });
    await drain();
    assert.deepEqual(
      sent.map((item) => item.appId),
      ["app-1", "app-2", "app-2", "app-1"],
    );

    // Switching to another run resets memory even when the previous run's board never updated.
    const nextRunBoard = {
      run: { id: "run-rescore-2", title: "Lượt chấm lại 2" },
      items: [boardRow("app-1")],
    };
    view.rerender({
      session,
      board: nextRunBoard,
      active: true,
      working: null,
      onQueued,
    });
    await drain();
    assert.equal(sent.length, 5);
    assert.equal(sent[4].runId, "run-rescore-2");
    assert.equal(sent[4].appId, "app-1");
  } finally {
    view?.unmount();
    performance.now = realPerformanceNow;
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  }
});

test("runBoardAi scopes retry keys by staffAuthorityKey on a reused MemorySessionState and drops settled entries", async () => {
  const instanceId = "00000000-0000-4000-8000-000000000001";
  const session = new MemorySessionState({
    instanceId,
    realmKey: "synthetic-rescore-authority",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  const sent = [];
  const outcomes = [
    async () => ({ response: { ok: false, status: 503 }, error: {} }),
    async () => ({ response: { ok: false, status: 503 }, error: {} }),
    async () => ({ response: { ok: false, status: 503 }, error: {} }),
    async () => ({ response: { ok: true, status: 200 }, data: {} }),
    async () => ({ response: { ok: true, status: 200 }, data: {} }),
    () => Promise.reject(new Error("connection lost")),
    async () => ({ response: { ok: true, status: 200 }, data: {} }),
    async () => ({ response: { ok: false, status: 503 }, error: {} }),
    async () => ({ response: { ok: false, status: 503 }, error: {} }),
    async () => ({ response: { ok: false, status: 503 }, error: {} }),
  ];
  session.client = () => ({
    POST: async (_apiPath, options) => {
      sent.push({
        userId: session.identity()?.user_id ?? null,
        sessionId: session.identity()?.session_id ?? null,
        key: options.params.header["Idempotency-Key"],
      });
      return outcomes.shift()();
    },
  });

  const signIn = (userId, sessionId) => {
    const accepted = session.accept(session.ticket(), {
      token: `tok-${sessionId}`,
      identity: {
        instance_id: instanceId,
        tenant_id: "tenant-1",
        user_id: userId,
        session_id: sessionId,
        role: "recruiter",
        login_name: userId,
        expires_at: "2099-01-01T00:00:00Z",
      },
    });
    assert.equal(accepted, true);
  };

  const row = { application_id: "app-1", ai_job: null };
  const unknownError = { name: "IntakeError", refused: false };

  // Account A gets transient 503s -> reuses its retry key within the same authority.
  signIn("user-a", "sess-a1");
  await assert.rejects(() => runBoardAi(session, "run-1", row), unknownError);
  await assert.rejects(() => runBoardAi(session, "run-1", row), unknownError);
  assert.equal(sent[1].key, sent[0].key);

  // Account A signs out and Account B signs in on the SAME MemorySessionState instance:
  // Account B must NEVER reuse Account A's unsettled Idempotency-Key.
  session.clear();
  signIn("user-b", "sess-b1");
  await assert.rejects(() => runBoardAi(session, "run-1", row), unknownError);
  assert.notEqual(
    sent[2].key,
    sent[0].key,
    "different staffAuthorityKey on the same session must not reuse the prior account's key",
  );

  // Account B retries its own 503 with the same key, then 200 OK settles and drops the entry.
  await runBoardAi(session, "run-1", row);
  assert.equal(sent[3].key, sent[2].key);

  // A subsequent request on the same ai_job gets a fresh key because settled entries are dropped.
  await runBoardAi(session, "run-1", row);
  assert.notEqual(sent[4].key, sent[3].key);

  // Even for the same user, a renewed session (new session_id / generation) rotates the key.
  await assert.rejects(() => runBoardAi(session, "run-1", row), unknownError);
  session.clear();
  signIn("user-b", "sess-b2");
  await runBoardAi(session, "run-1", row);
  assert.notEqual(
    sent[6].key,
    sent[5].key,
    "renewed session authority must not reuse the previous session's unsettled key",
  );

  // A signed-out session clears prior keys and never caches retry keys.
  await assert.rejects(() => runBoardAi(session, "run-1", row), unknownError);
  session.clear();
  await assert.rejects(() => runBoardAi(session, "run-1", row), unknownError);
  await assert.rejects(() => runBoardAi(session, "run-1", row), unknownError);
  assert.notEqual(sent[8].key, sent[7].key);
  assert.notEqual(sent[9].key, sent[8].key);

  // Even without a subscribe notification, a changed authority never reuses a prior key.
  let activeUser = "user-c";
  const silentKeys = [];
  const silentSession = {
    context: {
      realmKey: "synthetic-rescore-authority",
      mode: "standalone",
      origin: "http://127.0.0.1:1",
      instanceId,
    },
    identity: () => ({
      instance_id: instanceId,
      tenant_id: "tenant-1",
      user_id: activeUser,
      session_id: "sess-silent",
      role: "recruiter",
      login_name: activeUser,
      expires_at: "2099-01-01T00:00:00Z",
    }),
    ticket: () => ({ generation: 1, instanceId }),
    subscribe: () => () => {},
    client: () => ({
      POST: async (_apiPath, options) => {
        silentKeys.push(options.params.header["Idempotency-Key"]);
        return silentKeys.length === 1
          ? { response: { ok: false, status: 503 }, error: {} }
          : { response: { ok: true, status: 200 }, data: {} };
      },
    }),
  };
  await assert.rejects(
    () => runBoardAi(silentSession, "run-1", row),
    unknownError,
  );
  activeUser = "user-d";
  await runBoardAi(silentSession, "run-1", row);
  assert.notEqual(silentKeys[1], silentKeys[0]);
});

test("screening client appends shared local-AI unavailability reason with next step when server sends reason", async () => {
  const row = { application_id: "app-ai-reason", ai_job: null };

  const missingModelSession = fakeSession(async () => ({
    response: { ok: false, status: 409 },
    error: {
      code: "AI_UNAVAILABLE",
      message: "AI chưa khả dụng. Vẫn có thể chấm tay như bình thường.",
      reason: "LOCAL_AI_MODEL_MISSING",
    },
  }));
  await assert.rejects(
    () => runBoardAi(missingModelSession, "run-1", row),
    (error) => {
      assert.equal(error.code, "AI_UNAVAILABLE");
      assert.equal(error.refused, true);
      assert.ok(
        error.message.includes(
          "Thiếu tệp mô hình AI. Quản trị viên thêm ở Cài đặt > Mô hình AI.",
        ),
      );
      return true;
    },
  );

  // Reasons outside LOCAL_AI_UNAVAILABLE_REASONS (such as AI_DISABLED) leave the base message intact.
  const disabledSession = fakeSession(async () => ({
    response: { ok: false, status: 409 },
    error: {
      code: "AI_UNAVAILABLE",
      message: "AI chưa khả dụng. Vẫn có thể chấm tay như bình thường.",
      reason: "AI_DISABLED",
    },
  }));
  await assert.rejects(
    () => runBoardAi(disabledSession, "run-1", row),
    (error) => {
      assert.equal(
        error.message,
        "AI chưa khả dụng. Vẫn có thể chấm tay như bình thường.",
      );
      return true;
    },
  );
});

test("the board returns to the application just scored", async () => {
  const { rememberScreen, clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );

  const findHostIn = (node, pred) => {
    if (!node || typeof node !== "object") return null;
    if (pred(node)) return node;
    for (const child of node.children ?? []) {
      const hit = findHostIn(child, pred);
      if (hit) return hit;
    }
    return null;
  };

  const attachBoardQuery = (view, scrolled) => {
    const root = view.find(
      (n) => n.type === "div" && n.props["data-cv-screen"] !== undefined,
    );
    assert.ok(root);
    root.querySelector = (selector) => {
      const match = /^\[data-application-id="([^"]+)"\]$/u.exec(selector);
      if (!match) return null;
      const target = findHostIn(
        root,
        (n) => n.props?.["data-application-id"] === match[1],
      );
      if (target && !Object.hasOwn(target, "scrollIntoView")) {
        target.scrollIntoView = (opts) => {
          scrolled.push({ id: match[1], opts });
        };
      }
      return target;
    };
  };

  const makeBoard = (runId, items) => ({
    run: {
      id: runId,
      company_id: "comp-1",
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      title: `Lô ${runId}`,
      rubric_version: 2,
      created_at: "2026-12-10T08:00:00Z",
      source: null,
    },
    items,
    partial_rule: { min_weight_percent: 60, min_known: 2 },
    ai_ms_per_cv: null,
    newer_rubric: null,
  });

  const confirmedApp2 = {
    ...fullBoardRow({
      applicationId: "app-2",
      candidateId: "cand-2",
      candidateName: "Trần Thị Hai",
      documentId: "doc-2",
      extraction: "complete",
    }),
    confirmed: {
      kind: "staff_confirmed",
      revision: 1,
      total: "4.10",
      exact_total: "4.10",
      recommendation: "tot",
      rubric_version: 2,
      assessed_at: "2026-12-10T09:00:00Z",
      ai_assisted: false,
    },
  };
  const pendingApp1 = {
    ...fullBoardRow({
      applicationId: "app-1",
      candidateId: "cand-1",
      candidateName: "Nguyễn Văn Một",
      documentId: "doc-1",
      extraction: "complete",
    }),
    ai_estimate: {
      kind: "ai_estimate",
      proposal_id: "prop-1",
      total: "4.50",
      exact_total: "4.50",
    },
  };
  const foldedBand1App = {
    ...fullBoardRow({
      applicationId: "app-folded",
      candidateId: "cand-3",
      candidateName: "Lê Văn Gập",
      documentId: "doc-3",
      extraction: "complete",
    }),
    ai_coverage: {
      known: 1,
      weighted: 3,
      known_weight_percent: 30,
      exact_share: "0.3",
      unknown: [{ key: "sql", title: "SQL" }],
      mandatory_unknown: [],
      mandatory_below: [],
    },
  };

  // 1. Remembered app-2 moved to Confirmed: focused and scrolled once, never refocused on refresh.
  let boardLoads = 0;
  let releaseFirst;
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  const session = fakeBoardSession({
    getHandler: async (apiPath, options, identity) => {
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
        const runId = options.params.path.run_id;
        boardLoads += 1;
        if (boardLoads === 1) await firstGate;
        if (runId === "run-ret-3") {
          return {
            response: { ok: true, status: 200 },
            data: makeBoard(runId, [pendingApp1, foldedBand1App]),
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: makeBoard(runId, [pendingApp1, confirmedApp2]),
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    postHandler: async () => ({
      response: { ok: false, status: 404 },
      error: {},
    }),
  });

  const visibilityListeners = new Set();
  const prevDocument = globalThis.document;
  globalThis.document = {
    ...makeBoardDocument(),
    addEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.delete(fn);
    },
  };

  clearScreenMemory();
  rememberScreen(session, "screening.return:run-ret-1", "app-2");
  const scrolled = [];
  const view1 = mount(ScreeningBoardPage, {
    session,
    runId: "run-ret-1",
    blocked: false,
    pollMs: 25,
    aiQueueOrder: "arrival",
  });
  try {
    attachBoardQuery(view1, scrolled);
    releaseFirst();
    await view1.waitFor(
      () =>
        globalThis.document.activeElement?.props?.["data-application-id"] ===
        "app-2",
    );
    assert.deepEqual(scrolled, [{ id: "app-2", opts: { block: "center" } }]);

    // Trigger a refresh via visibilitychange after moving focus away: must not steal focus back.
    globalThis.document.activeElement = null;
    globalThis.document.hidden = false;
    const loadsBeforeRefresh = boardLoads;
    await new Promise((resolve) => setTimeout(resolve, 40));
    for (const fn of visibilityListeners) fn();
    await view1.waitFor(() => boardLoads > loadsBeforeRefresh);
    await view1.flush();
    assert.equal(globalThis.document.activeElement, null);
  } finally {
    view1.unmount();
  }

  // 2. Missing application id leaves focus untouched (no row link focused).
  globalThis.document.activeElement = null;
  rememberScreen(session, "screening.return:run-ret-2", "app-gone");
  const view2 = mount(ScreeningBoardPage, {
    session,
    runId: "run-ret-2",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
  });
  try {
    attachBoardQuery(view2, []);
    await view2.waitFor(() => view2.text().includes("Trần Thị Hai"));
    await view2.flush();
    assert.equal(globalThis.document.activeElement, null);
  } finally {
    view2.unmount();
  }

  // 3. Remembered row inside a folded band opens that band and focuses the row.
  globalThis.document.activeElement = null;
  rememberScreen(session, "screening.return:run-ret-3", "app-folded");
  const scrolledFolded = [];
  const view3 = mount(ScreeningBoardPage, {
    session,
    runId: "run-ret-3",
    blocked: false,
    pollMs: 60_000,
    aiQueueOrder: "arrival",
  });
  try {
    attachBoardQuery(view3, scrolledFolded);
    await view3.waitFor(
      () =>
        globalThis.document.activeElement?.props?.["data-application-id"] ===
        "app-folded",
    );
    assert.ok(view3.text().includes("Lê Văn Gập"));
    assert.deepEqual(scrolledFolded, [
      { id: "app-folded", opts: { block: "center" } },
    ]);
  } finally {
    view3.unmount();
    clearScreenMemory();
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test("the batch warns before consents end", async () => {
  const soonIso = new Date(Date.now() + 30 * 60 * 60 * 1000).toISOString();
  const laterIso = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();

  const makeConsentBoard = (runId, expiresAt) => ({
    run: {
      id: runId,
      company_id: "comp-1",
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      title: "Lô kiểm tra hạn đồng ý",
      rubric_version: 2,
      created_at: "2026-12-10T08:00:00Z",
      source: null,
    },
    items: [
      {
        ...fullBoardRow({
          applicationId: "app-conf-1",
          candidateId: "cand-conf-1",
          candidateName: "Nguyễn Văn Đã Chấm",
          documentId: "doc-conf-1",
          extraction: "complete",
        }),
        consent_expires_at: expiresAt,
        confirmed: {
          total: "4.20",
          exact_total: "4.20",
          recommendation: "tot",
          assessed_at: "2026-12-10T09:00:00Z",
          ai_assisted: false,
        },
      },
      {
        ...fullBoardRow({
          applicationId: "app-pend-1",
          candidateId: "cand-pend-1",
          candidateName: "Trần Thị Chờ Một",
          documentId: "doc-pend-1",
          extraction: "complete",
        }),
        consent_expires_at: expiresAt,
        ai_estimate: { total: "4.00", exact_total: "4.00" },
      },
      {
        ...fullBoardRow({
          applicationId: "app-pend-2",
          candidateId: "cand-pend-2",
          candidateName: "Lê Văn Chờ Hai",
          documentId: "doc-pend-2",
          extraction: "complete",
        }),
        consent_expires_at: expiresAt,
        ai_estimate: { total: "3.50", exact_total: "3.50" },
      },
    ],
    partial_rule: { min_weight_percent: 60, min_known: 2 },
    ai_ms_per_cv: null,
    newer_rubric: null,
  });

  const makeSessionFor = (board) =>
    fakeBoardSession({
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
          return { response: { ok: true, status: 200 }, data: board };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      postHandler: async () => ({
        response: { ok: false, status: 404 },
        error: {},
      }),
    });

  const prevDocument = globalThis.document;
  globalThis.document = makeBoardDocument();
  let viewSoon;
  let viewLater;
  try {
    // 3 rows expiring in ~30 hours: 1 confirmed + 2 pending -> banner counts only the 2 pending, all 3 rows show the badge.
    viewSoon = mount(ScreeningBoardPage, {
      session: makeSessionFor(makeConsentBoard("run-consent-soon", soonIso)),
      runId: "run-consent-soon",
      blocked: false,
      pollMs: 60_000,
      aiQueueOrder: "arrival",
    });
    await viewSoon.waitFor(() => viewSoon.text().includes("Chờ chấm (2)"));
    const soonText = viewSoon.text();
    assert.ok(
      soonText.includes(
        "Chấm trước 2 hồ sơ chưa chấm sắp hết hạn đồng ý trong 2 ngày.",
      ),
    );
    const consentBadges = viewSoon.findAll(
      (n) =>
        n.props["data-slot"] === "cv-badge" &&
        n.text().trim() === "Đồng ý còn 1 ngày",
    );
    assert.equal(consentBadges.length, 3);
    viewSoon.unmount();

    // All rows with 5 days left -> no warning banner and no consent badge.
    viewLater = mount(ScreeningBoardPage, {
      session: makeSessionFor(makeConsentBoard("run-consent-later", laterIso)),
      runId: "run-consent-later",
      blocked: false,
      pollMs: 60_000,
      aiQueueOrder: "arrival",
    });
    await viewLater.waitFor(() => viewLater.text().includes("Chờ chấm (2)"));
    const laterText = viewLater.text();
    assert.equal(laterText.includes("sắp hết hạn đồng ý"), false);
    assert.equal(laterText.includes("Đồng ý còn"), false);
  } finally {
    viewSoon?.unmount();
    viewLater?.unmount();
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test("IntakeDialog defaults the screening run title to Lô DD/MM/YYYY HH:mm in local time", async () => {
  const { IntakeDialog } = loadTsxModule(
    "apps/desktop/src/screening/intake-dialog.tsx",
  );
  const RealDate = globalThis.Date;
  const fixedInstant = new RealDate(2026, 11, 24, 14, 5, 0);
  class FixedDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(fixedInstant.getTime());
      else super(...args);
    }
    static now() {
      return fixedInstant.getTime();
    }
  }

  const session = fakeBoardSession({
    getHandler: async (apiPath) => {
      if (apiPath === "/staff/v1/candidates/metadata") {
        return {
          response: { ok: true, status: 200 },
          data: {
            next_after: null,
            source_kinds: ["staff_entry"],
            constraints: {
              name_characters: 120,
              email_characters: 160,
              phone_characters: 40,
              source_characters: 500,
              reason_characters: 500,
              search_characters: 120,
            },
            policies: [],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    postHandler: async () => ({
      response: { ok: false, status: 404 },
      error: {},
    }),
  });

  let view;
  globalThis.Date = FixedDate;
  try {
    view = mount(IntakeDialog, {
      session,
      positionId: "pos-1",
      positionTitle: "Kỹ sư Backend",
      progressIntervalMs: 5000,
      syntheticAttestation: false,
      onClose: () => {},
      onStarted: () => {},
    });
    const titleInput = view.find(
      (n) =>
        n.type === "input" && n.props["aria-label"] === "Tên lượt sàng lọc",
    );
    assert.ok(titleInput);
    assert.equal(titleInput.props.value, "Lô 24/12/2026 14:05");
  } finally {
    view?.unmount();
    globalThis.Date = RealDate;
  }
});

test("ScreeningBoardPage clears sent read and AI marks when a newer CV D2 or newer AI job arrives on the reloaded board", async () => {
  const prevDocument = globalThis.document;
  globalThis.document = makeBoardDocument();

  const makeSource = (id) => ({
    run: {
      id,
      company_id: "comp-1",
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      title: "Lượt gốc",
      rubric_version: 1,
      created_at: "2026-12-10T08:00:00Z",
      source: null,
    },
    items: [],
    partial_rule: { min_weight_percent: 60, min_known: 2 },
    ai_ms_per_cv: null,
    newer_rubric: null,
  });

  try {
    // Scenario A (CV read): readCv(doc-1) completes while doc-2 (pending) arrives on the reloaded board.
    {
      let docId = "doc-1";
      let extraction = "pending";
      let aiJob = null;
      const extractedDocs = [];
      const aiDocs = [];
      const session = fakeBoardSession({
        getHandler: async (apiPath, options, identity) => {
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
            if (options.params.path.run_id === "run-sent-src-a") {
              return {
                response: { ok: true, status: 200 },
                data: makeSource("run-sent-src-a"),
              };
            }
            return {
              response: { ok: true, status: 200 },
              data: {
                run: {
                  id: "run-sent-read",
                  company_id: "comp-1",
                  position_id: "pos-1",
                  position_title: "Kỹ sư Backend",
                  title: "Lượt chấm lại đổi CV",
                  rubric_version: 2,
                  created_at: "2026-12-10T09:00:00Z",
                  source: {
                    id: "run-sent-src-a",
                    title: "Lượt gốc",
                    rubric_version: 1,
                  },
                },
                items: [
                  fullBoardRow({
                    applicationId: "app-1",
                    candidateId: "cand-1",
                    candidateName: "Nguyễn Đổi CV",
                    documentId: docId,
                    extraction,
                    aiJob,
                  }),
                ],
                partial_rule: { min_weight_percent: 60, min_known: 2 },
                ai_ms_per_cv: null,
                newer_rubric: null,
              },
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}") {
            return {
              response: { ok: true, status: 200 },
              data: { id: "cand-1", revision: 2 },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        postHandler: async (apiPath, options) => {
          if (apiPath.endsWith("/extraction")) {
            const requestedDoc = options.params.path.document_id;
            extractedDocs.push(requestedDoc);
            if (requestedDoc === "doc-1") {
              docId = "doc-2";
              extraction = "pending";
            } else {
              extraction = "complete";
            }
            return {
              response: { ok: true, status: 200 },
              data: { state: "complete" },
            };
          }
          if (apiPath.endsWith("/ai-assessments")) {
            aiDocs.push(docId);
            aiJob = {
              id: "job-2",
              state: "queued",
              created_at: "2026-12-10T09:05:00Z",
              started_at: null,
              finished_at: null,
              step: null,
              step_started_at: null,
              error_code: null,
              source_document_id: docId,
            };
            return { response: { ok: true, status: 200 }, data: {} };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(ScreeningBoardPage, {
        session,
        runId: "run-sent-read",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
      });
      try {
        await view.waitFor(
          () => aiDocs.includes("doc-2") && view.text().includes("Chờ AI đọc"),
        );
        await new Promise((resolve) => setTimeout(resolve, 25));
        await view.flush();
        assert.deepEqual(extractedDocs, ["doc-1", "doc-2"]);
        assert.deepEqual(aiDocs, ["doc-2"]);
        assert.equal(
          /Đang đọc lại \d+ CV trước khi gửi AI/u.test(view.text()),
          false,
        );
        assert.equal(/Đang gửi \d+ hồ sơ cho AI/u.test(view.text()), false);
      } finally {
        view.unmount();
      }
    }

    // Scenario B (AI job): runBoardAi(doc-1) completes, next board shows J1 completed on doc-1 while doc-2 is already complete.
    {
      let docId = "doc-1";
      let aiJob = null;
      let aiProposal = null;
      const aiKeys = [];
      const session = fakeBoardSession({
        getHandler: async (apiPath, options, identity) => {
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
            if (options.params.path.run_id === "run-sent-src-b") {
              return {
                response: { ok: true, status: 200 },
                data: makeSource("run-sent-src-b"),
              };
            }
            return {
              response: { ok: true, status: 200 },
              data: {
                run: {
                  id: "run-sent-ai",
                  company_id: "comp-1",
                  position_id: "pos-1",
                  position_title: "Kỹ sư Backend",
                  title: "Lượt chấm lại AI CV mới",
                  rubric_version: 2,
                  created_at: "2026-12-10T09:00:00Z",
                  source: {
                    id: "run-sent-src-b",
                    title: "Lượt gốc",
                    rubric_version: 1,
                  },
                },
                items: [
                  {
                    ...fullBoardRow({
                      applicationId: "app-1",
                      candidateId: "cand-1",
                      candidateName: "Trần AI CV Mới",
                      documentId: docId,
                      extraction: "complete",
                      aiJob,
                    }),
                    ai_proposal: aiProposal,
                  },
                ],
                partial_rule: { min_weight_percent: 60, min_known: 2 },
                ai_ms_per_cv: null,
                newer_rubric: null,
              },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        postHandler: async (apiPath, options) => {
          if (apiPath.endsWith("/ai-assessments")) {
            aiKeys.push(options.params.header["Idempotency-Key"]);
            if (aiKeys.length === 1) {
              docId = "doc-2";
              aiJob = {
                id: "job-1",
                state: "completed",
                created_at: "2026-12-10T09:01:00Z",
                started_at: "2026-12-10T09:01:00Z",
                finished_at: "2026-12-10T09:02:00Z",
                step: null,
                step_started_at: null,
                error_code: null,
                source_document_id: "doc-1",
              };
              aiProposal = { source_state: "replaced" };
            } else {
              aiJob = {
                id: "job-2",
                state: "queued",
                created_at: "2026-12-10T09:03:00Z",
                started_at: null,
                finished_at: null,
                step: null,
                step_started_at: null,
                error_code: null,
                source_document_id: "doc-2",
              };
              aiProposal = null;
            }
            return { response: { ok: true, status: 200 }, data: {} };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(ScreeningBoardPage, {
        session,
        runId: "run-sent-ai",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
      });
      try {
        await view.waitFor(
          () => aiKeys.length === 2 && view.text().includes("Chờ AI đọc"),
        );
        await new Promise((resolve) => setTimeout(resolve, 25));
        await view.flush();
        assert.equal(aiKeys.length, 2);
        assert.notEqual(aiKeys[1], aiKeys[0]);
        assert.equal(/Đang gửi \d+ hồ sơ cho AI/u.test(view.text()), false);
      } finally {
        view.unmount();
      }
    }
  } finally {
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test("ScreeningBoardPage drops queue failures and skips askAll reads or AI once a row is confirmed elsewhere", async () => {
  const confirmedSummary = {
    total: "4.20",
    exact_total: "4.20",
    recommendation: "tot",
    assessed_at: "2026-12-10T09:10:00Z",
    ai_assisted: false,
  };
  const visibilityListeners = new Set();
  const prevDocument = globalThis.document;
  globalThis.document = {
    ...makeBoardDocument(),
    addEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "visibilitychange") visibilityListeners.delete(fn);
    },
  };

  try {
    // Branch A: Row fails extraction in queue -> confirmed elsewhere -> ghost failure clears from AiStatus.
    {
      let confirmed = null;
      let boardLoads = 0;
      const session = fakeBoardSession({
        getHandler: async (apiPath, options, identity) => {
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
            if (options.params.path.run_id === "run-ghost-src") {
              return {
                response: { ok: true, status: 200 },
                data: {
                  run: {
                    id: "run-ghost-src",
                    company_id: "comp-1",
                    position_id: "pos-1",
                    position_title: "Kỹ sư Backend",
                    title: "Lượt gốc",
                    rubric_version: 1,
                    created_at: "2026-12-10T08:00:00Z",
                    source: null,
                  },
                  items: [],
                  partial_rule: { min_weight_percent: 60, min_known: 2 },
                  ai_ms_per_cv: null,
                  newer_rubric: null,
                },
              };
            }
            boardLoads += 1;
            return {
              response: { ok: true, status: 200 },
              data: {
                run: {
                  id: "run-ghost-fail",
                  company_id: "comp-1",
                  position_id: "pos-1",
                  position_title: "Kỹ sư Backend",
                  title: "Lượt chấm lại lỗi ma",
                  rubric_version: 2,
                  created_at: "2026-12-10T09:00:00Z",
                  source: {
                    id: "run-ghost-src",
                    title: "Lượt gốc",
                    rubric_version: 1,
                  },
                },
                items: [
                  {
                    ...fullBoardRow({
                      applicationId: "app-1",
                      candidateId: "cand-1",
                      candidateName: "Nguyễn Đã Chấm",
                      documentId: "doc-1",
                      extraction: "pending",
                    }),
                    confirmed,
                  },
                ],
                partial_rule: { min_weight_percent: 60, min_known: 2 },
                ai_ms_per_cv: null,
                newer_rubric: null,
              },
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}") {
            return {
              response: { ok: true, status: 200 },
              data: { id: "cand-1", revision: 2 },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        postHandler: async (apiPath) => {
          if (apiPath.endsWith("/extraction")) {
            return {
              response: { ok: true, status: 200 },
              data: { state: "failed" },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(ScreeningBoardPage, {
        session,
        runId: "run-ghost-fail",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
      });
      try {
        await view.waitFor(() =>
          view.text().includes("1 hồ sơ chưa gửi được cho AI"),
        );
        confirmed = confirmedSummary;
        const before = boardLoads;
        for (const fn of visibilityListeners) fn();
        await view.waitFor(
          () => boardLoads > before && view.text().includes("Đã chấm (1)"),
        );
        await view.flush();
        assert.equal(view.text().includes("chưa gửi được cho AI"), false);
        assert.equal(view.text().includes("Chưa gửi được cho AI"), false);
      } finally {
        view.unmount();
      }
    }

    // Branch B: askAll skips both readCv and runBoardAi for rows confirmed elsewhere before their turn.
    {
      let app1Job = null;
      let app2Confirmed = null;
      let app3Confirmed = null;
      const aiCalls = [];
      const extractCalls = [];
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
            return {
              response: { ok: true, status: 200 },
              data: {
                run: {
                  id: "run-askall-confirmed",
                  company_id: "comp-1",
                  position_id: "pos-1",
                  position_title: "Kỹ sư Backend",
                  title: "Lượt chạy AI bỏ qua đã chấm",
                  rubric_version: 2,
                  created_at: "2026-12-10T09:00:00Z",
                  source: null,
                },
                items: [
                  fullBoardRow({
                    applicationId: "app-1",
                    candidateId: "cand-1",
                    candidateName: "Nguyễn Một",
                    documentId: "doc-1",
                    extraction: "complete",
                    aiJob: app1Job,
                  }),
                  {
                    ...fullBoardRow({
                      applicationId: "app-2",
                      candidateId: "cand-2",
                      candidateName: "Trần Hai",
                      documentId: "doc-2",
                      extraction: "pending",
                    }),
                    confirmed: app2Confirmed,
                  },
                  {
                    ...fullBoardRow({
                      applicationId: "app-3",
                      candidateId: "cand-3",
                      candidateName: "Lê Ba",
                      documentId: "doc-3",
                      extraction: "complete",
                    }),
                    confirmed: app3Confirmed,
                  },
                ],
                partial_rule: { min_weight_percent: 60, min_known: 2 },
                ai_ms_per_cv: null,
                newer_rubric: null,
              },
            };
          }
          if (apiPath === "/staff/v1/candidates/{candidate_id}") {
            return {
              response: { ok: true, status: 200 },
              data: { id: "cand-2", revision: 2 },
            };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
        postHandler: async (apiPath, options) => {
          if (apiPath.endsWith("/extraction")) {
            extractCalls.push(options.params.path.document_id);
            return {
              response: { ok: true, status: 200 },
              data: { state: "complete" },
            };
          }
          if (apiPath.endsWith("/ai-assessments")) {
            const appId = options.params.path.application_id;
            aiCalls.push(appId);
            if (appId === "app-1") {
              app1Job = {
                id: "job-1",
                state: "queued",
                created_at: "2026-12-10T09:05:00Z",
                started_at: null,
                finished_at: null,
                step: null,
                step_started_at: null,
                error_code: null,
                source_document_id: "doc-1",
              };
              app2Confirmed = confirmedSummary;
              app3Confirmed = confirmedSummary;
            }
            return { response: { ok: true, status: 200 }, data: {} };
          }
          return { response: { ok: false, status: 404 }, error: {} };
        },
      });
      const view = mount(ScreeningBoardPage, {
        session,
        runId: "run-askall-confirmed",
        blocked: false,
        pollMs: 60_000,
        aiQueueOrder: "arrival",
      });
      try {
        const askBtn = () =>
          view.find(
            (n) =>
              n.type === "button" && n.text().trim() === "Chạy AI cho 3 hồ sơ",
          );
        await view.waitFor(() => askBtn() !== null);
        askBtn().props.onClick();
        await view.waitFor(
          () =>
            view.text().includes("Đã chấm (2)") &&
            view.text().includes("Chờ AI đọc"),
        );
        await new Promise((resolve) => setTimeout(resolve, 25));
        await view.flush();
        assert.deepEqual(aiCalls, ["app-1"]);
        assert.deepEqual(extractCalls, []);
        assert.equal(/Đang gửi \d+ hồ sơ cho AI/u.test(view.text()), false);
        assert.equal(
          /Đang đọc lại \d+ CV trước khi gửi AI/u.test(view.text()),
          false,
        );
      } finally {
        view.unmount();
      }
    }
  } finally {
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test("Y4-02: useRunAiQueue and intakePorts ignore wall-clock rollbacks on parked retries", async () => {
  const realDateNow = Date.now;
  const realPerformanceNow = performance.now;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const drain = () => new Promise((resolve) => realSetTimeout(resolve, 25));

  let wallNow = 1_800_000_000_000;
  let monoNow = 10_000;
  const scheduled = [];
  Date.now = () => wallNow;
  performance.now = () => monoNow;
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
    const extracts = [];
    const session = fakeBoardSession({
      getHandler: async (apiPath) =>
        apiPath === "/staff/v1/candidates/{candidate_id}"
          ? { response: { ok: true, status: 200 }, data: { revision: 2 } }
          : { response: { ok: false, status: 404 }, error: {} },
      postHandler: async (apiPath, options) => {
        if (apiPath.endsWith("/extraction")) {
          extracts.push(options.params.path.document_id);
          if (extracts.length === 1) {
            return {
              response: { ok: false, status: 503 },
              error: {
                code: "PDF_EXTRACTION_BUSY",
                message: "Đang đọc CV khác.",
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: { state: "complete" },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const row = {
      ...boardRow("app-1"),
      rubric_matches_run: true,
      ai_job: {
        id: "job-1",
        state: "completed",
        source_document_id: "doc-app-1",
      },
      ai_proposal: { source_state: "current" },
      document: {
        document_id: "doc-app-1",
        upload: "ready",
        extraction: "pending",
      },
    };
    const board = { run: { id: "run-clock-1", title: "Lô" }, items: [row] };
    const scope = {
      all: false,
      asked: new Map(),
      readOnly: new Set(["app-1"]),
    };
    let queuedCount = 0;
    const onQueued = () => {
      queuedCount += 1;
    };
    view = mount(QueueHarness, {
      session,
      board,
      active: true,
      scope,
      working: null,
      onQueued,
    });
    await drain();

    assert.deepEqual(extracts, ["doc-app-1"]);
    const firstTimer = scheduled.filter((entry) => !entry.cleared);
    assert.equal(firstTimer.length, 1);
    assert.equal(firstTimer[0].delay, READ_CV_BUSY_RETRY_MS);

    // Roll wall clock back 30 days (> 2^31-1 ms); monotonic clock moves +1s.
    wallNow -= 30 * 86_400_000;
    monoNow += 1_000;
    view.rerender({
      session,
      board,
      active: true,
      scope,
      working: "app-other",
      onQueued,
    });
    await drain();

    const activeTimers = scheduled.filter((entry) => !entry.cleared);
    assert.equal(activeTimers.length, 1);
    assert.equal(activeTimers[0].delay, READ_CV_BUSY_RETRY_MS - 1_000);

    // Advancing monotonic time by the remaining wait wakes the queue.
    monoNow += READ_CV_BUSY_RETRY_MS - 1_000;
    activeTimers[0].fn();
    await drain();
    assert.deepEqual(extracts, ["doc-app-1", "doc-app-1"]);
    assert.equal(queuedCount, 1);

    // intakePorts.now() also uses monotonic time, ignoring wall-clock jumps.
    const ports = intakePorts(session, {
      runId: "run-clock-1",
      positionId: "pos-1",
      candidate: {},
      progressIntervalMs: 1000,
    });
    assert.equal(ports.now(), monoNow);
  } finally {
    view?.unmount();
    Date.now = realDateNow;
    performance.now = realPerformanceNow;
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  }
});
