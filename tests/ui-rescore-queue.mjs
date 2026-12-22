// Mounted tests for useRunAiQueue: advancing past busy rows without waiting for a poll,
// waking up after backoff even when the board stops polling, and cleaning up on unmount.
import assert from "node:assert/strict";
import test from "node:test";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const { useRunAiQueue } = loadTsxModule(
  "apps/desktop/src/screening/rescore.tsx",
);
const { RUN_AI_BUSY_RETRY_MS } = loadTsxModule(
  "apps/desktop/src/screening/orchestrator.ts",
);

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
