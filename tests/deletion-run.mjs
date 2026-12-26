import assert from "node:assert/strict";
import test from "node:test";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const h = HarnessReact.createElement;

const {
  DELETE_FAILED,
  advance,
  deletedIds,
  finished,
  keptIds,
  newRun,
  outcomeOf,
} = loadTsxModule("apps/desktop/src/deletion/run.ts");
const { useDeleteRun } = loadTsxModule(
  "apps/desktop/src/deletion/use-delete-run.ts",
);
const { removeCandidate } = loadTsxModule(
  "apps/desktop/src/candidates/erasure-model.ts",
);
const { deleteOneCompany } = loadTsxModule(
  "apps/desktop/src/companies/delete-model.ts",
);
const { CompanyRequestError } = loadTsxModule(
  "packages/api-client/src/company.ts",
);
const { RetryKey } = loadTsxModule("packages/api-client/src/retry.ts");

const targets = [
  { id: "1", label: "Mục 1", revision: 1 },
  { id: "2", label: "Mục 2", revision: 2 },
  { id: "3", label: "Mục 3", revision: 3 },
];

test("advance deletes all targets sequentially and notifies on each step", async () => {
  const initial = newRun(targets);
  const seen = [];
  const snapshots = [];
  const result = await advance(
    initial,
    async (target) => {
      seen.push(target.id);
      return { kind: "deleted", filesPending: target.id === "2" };
    },
    () => false,
    (next) => {
      snapshots.push(next);
    },
  );
  assert.deepEqual(seen, ["1", "2", "3"]);
  assert.equal(result.position, 3);
  assert.equal(finished(result), true);
  assert.equal(result.stopped, false);
  assert.equal(result.filesPending, 1);
  assert.deepEqual(deletedIds(result), ["1", "2", "3"]);
  assert.equal(snapshots.length, 3);
  assert.equal(result.targets, initial.targets);
});

test("advance records kept target and keeps going with remaining targets", async () => {
  const result = await advance(
    newRun(targets),
    async (target) =>
      target.id === "2"
        ? { kind: "kept", reason: "Chính sách không cho xóa." }
        : { kind: "deleted", filesPending: false },
    () => false,
    () => {},
  );
  assert.equal(result.position, 3);
  assert.equal(finished(result), true);
  assert.deepEqual(deletedIds(result), ["1", "3"]);
  assert.deepEqual(keptIds(result), ["2"]);
  assert.equal(result.kept.length, 1);
  assert.equal(result.kept[0].target.id, "2");
  assert.equal(result.kept[0].reason, "Chính sách không cho xóa.");
});

test("advance pauses on interruption and resumes from the same target without repeating earlier ones", async () => {
  const calls = [];
  let failSecond = true;
  const first = await advance(
    newRun(targets),
    async (target) => {
      calls.push(target.id);
      if (target.id === "2" && failSecond) {
        failSecond = false;
        return { kind: "interrupted", reason: "Mất kết nối." };
      }
      return { kind: "deleted", filesPending: false };
    },
    () => false,
    () => {},
  );
  assert.equal(first.position, 1);
  assert.equal(first.interruption, "Mất kết nối.");
  assert.equal(finished(first), false);
  assert.deepEqual(calls, ["1", "2"]);

  const resumed = await advance(
    first,
    async (target) => {
      calls.push(target.id);
      return { kind: "deleted", filesPending: false };
    },
    () => false,
    () => {},
  );
  assert.equal(resumed.position, 3);
  assert.equal(resumed.interruption, null);
  assert.equal(finished(resumed), true);
  assert.deepEqual(calls, ["1", "2", "2", "3"]);
  assert.deepEqual(deletedIds(resumed), ["1", "2", "3"]);
});

test("stopRequested stops cleanly after the current item, including after the last item", async () => {
  let stop = false;
  const calls = [];
  const afterFirst = await advance(
    newRun(targets),
    async (target) => {
      calls.push(target.id);
      if (target.id === "1") stop = true;
      return { kind: "deleted", filesPending: false };
    },
    () => stop,
    () => {},
  );
  assert.equal(afterFirst.position, 1);
  assert.equal(afterFirst.interruption, null);
  assert.equal(afterFirst.stopped, true);
  assert.deepEqual(calls, ["1"]);

  // Stop pressed while the very last target is running sets stopped=true so a second step waits.
  let stopDuringLast = false;
  const twoTargets = targets.slice(0, 2);
  let companyDeleted = false;
  const stoppedAtEnd = await advance(
    newRun(twoTargets),
    async (target) => {
      if (target.id === "2") stopDuringLast = true;
      return { kind: "deleted", filesPending: false };
    },
    () => stopDuringLast,
    () => {},
  );
  assert.equal(stoppedAtEnd.position, 2);
  assert.equal(finished(stoppedAtEnd), true);
  assert.equal(stoppedAtEnd.stopped, true);
  assert.equal(stoppedAtEnd.interruption, null);
  if (finished(stoppedAtEnd) && !stoppedAtEnd.stopped) companyDeleted = true;
  assert.equal(companyDeleted, false);

  // Resuming clears stopped=false without re-running completed people, letting the company step run.
  const resumedCalls = [];
  const continued = await advance(
    stoppedAtEnd,
    async (target) => {
      resumedCalls.push(target.id);
      return { kind: "deleted", filesPending: false };
    },
    () => false,
    () => {},
  );
  assert.deepEqual(resumedCalls, []);
  assert.equal(finished(continued), true);
  assert.equal(continued.stopped, false);
  if (finished(continued) && !continued.stopped) companyDeleted = true;
  assert.equal(companyDeleted, true);
});

test("advance turns a thrown Error from remove into an interruption", async () => {
  const result = await advance(
    newRun(targets),
    async () => {
      throw new Error("boom");
    },
    () => false,
    () => {},
  );
  assert.equal(result.position, 0);
  assert.equal(result.interruption, DELETE_FAILED);
});

test("outcomeOf classifies 404, transient/auth errors, candidate codes and company 409s", () => {
  assert.deepEqual(
    outcomeOf(
      { status: 404, code: "CANDIDATE_NOT_FOUND", message: "Không thấy" },
      "candidate",
    ),
    { kind: "deleted", filesPending: false },
  );
  assert.deepEqual(
    outcomeOf(
      { status: 404, code: "COMPANY_NOT_FOUND", message: "Không thấy" },
      "company",
    ),
    { kind: "deleted", filesPending: false },
  );
  for (const status of [0, 401, 403, 408, 429, 500, 503]) {
    assert.equal(
      outcomeOf({ status, code: "ERR", message: "Lỗi" }, "candidate").kind,
      "interrupted",
      `candidate ${String(status)}`,
    );
    assert.equal(
      outcomeOf({ status, code: "ERR", message: "Lỗi" }, "company").kind,
      "interrupted",
      `company ${String(status)}`,
    );
  }
  assert.deepEqual(
    outcomeOf(
      {
        status: 409,
        code: "ERASURE_POLICY_REQUIRED",
        message: "Chính sách không cho xóa.",
      },
      "candidate",
    ),
    { kind: "kept", reason: "Chính sách không cho xóa." },
  );
  assert.deepEqual(
    outcomeOf(
      {
        status: 409,
        code: "ERASURE_AUTH_REVOKED",
        message: "Chính sách không cho xóa.",
      },
      "candidate",
    ),
    { kind: "kept", reason: "Chính sách không cho xóa." },
  );
  assert.deepEqual(
    outcomeOf(
      {
        status: 409,
        code: "CANDIDATE_APPLIED_ELSEWHERE",
        message: "Vừa có hồ sơ ở công ty khác.",
      },
      "candidate",
    ),
    { kind: "kept", reason: "Vừa có hồ sơ ở công ty khác." },
  );
  assert.deepEqual(
    outcomeOf(
      {
        status: 409,
        code: "CANDIDATE_REVISION_CONFLICT",
        message: "Hồ sơ vừa đổi.",
      },
      "candidate",
    ),
    { kind: "kept", reason: "Hồ sơ vừa đổi." },
  );
  assert.deepEqual(
    outcomeOf(
      { status: 409, code: "SCOPE_DENIED", message: "Hồ sơ vừa thay đổi." },
      "candidate",
    ),
    { kind: "interrupted", reason: "Hồ sơ vừa thay đổi." },
  );
  assert.deepEqual(
    outcomeOf(
      { status: 422, code: "ERASURE_INPUT_INVALID", message: "Không hợp lệ." },
      "candidate",
    ),
    { kind: "interrupted", reason: "Không hợp lệ." },
  );
  assert.deepEqual(
    outcomeOf(
      {
        status: 409,
        code: "COMPANY_CONTENTS_CHANGED",
        message: "Công ty vừa có thêm hồ sơ.",
      },
      "company",
    ),
    { kind: "kept", reason: "Công ty vừa có thêm hồ sơ." },
  );
  assert.deepEqual(
    outcomeOf(
      { status: 422, code: "COMPANY_INPUT_INVALID", message: "Không hợp lệ." },
      "company",
    ),
    { kind: "interrupted", reason: "Không hợp lệ." },
  );
});

test("removeCandidate classifies RETRY_TRANSACTION, SCOPE_DENIED, ERASURE_POLICY_REQUIRED and CANDIDATE_REVISION_CONFLICT", async () => {
  const fakeSession = (reply) => ({
    client: () => ({
      POST: async () => reply,
    }),
  });
  const target = { id: "c1", label: "Nguyễn A", revision: 3 };

  assert.deepEqual(
    await removeCandidate(
      fakeSession({
        response: { ok: false, status: 503 },
        error: { code: "RETRY_TRANSACTION", message: "Thử lại giao dịch." },
      }),
      target,
    ),
    { kind: "interrupted", reason: "Thử lại giao dịch." },
  );
  assert.deepEqual(
    await removeCandidate(
      fakeSession({
        response: { ok: false, status: 409 },
        error: { code: "SCOPE_DENIED", message: "Dữ liệu vừa thay đổi." },
      }),
      target,
    ),
    { kind: "interrupted", reason: "Dữ liệu vừa thay đổi." },
  );
  assert.deepEqual(
    await removeCandidate(
      fakeSession({
        response: { ok: false, status: 409 },
        error: {
          code: "ERASURE_POLICY_REQUIRED",
          message: "Chính sách không cho xóa.",
        },
      }),
      target,
    ),
    { kind: "kept", reason: "Chính sách không cho xóa." },
  );
  assert.deepEqual(
    await removeCandidate(
      fakeSession({
        response: { ok: false, status: 409 },
        error: {
          code: "CANDIDATE_REVISION_CONFLICT",
          message: "Hồ sơ vừa đổi.",
        },
      }),
      target,
    ),
    { kind: "kept", reason: "Hồ sơ vừa đổi." },
  );
});

test("deleteOneCompany preserves RetryKey on 503 RETRY_TRANSACTION and resends the same Idempotency-Key", async () => {
  const keys = [];
  let attempt = 0;
  const fakeRepo = {
    delete: async (_id, _body, key) => {
      keys.push(key);
      attempt += 1;
      if (attempt === 1) {
        throw new CompanyRequestError(503, {
          code: "RETRY_TRANSACTION",
          message: "Xung đột giao dịch, thử lại.",
          field: null,
          action: "retry_same_key",
        });
      }
      return { id: "comp-1", replayed: false };
    },
  };
  const retry = new RetryKey();
  const item = {
    id: "comp-1",
    name: "Công ty A",
    revision: 1,
    positions: 2,
    applications: 5,
    unsupported: false,
  };

  const first = await deleteOneCompany(fakeRepo, item, retry);
  assert.deepEqual(first, {
    kind: "interrupted",
    reason: "Xung đột giao dịch, thử lại.",
  });

  const second = await deleteOneCompany(fakeRepo, item, retry);
  assert.deepEqual(second, { kind: "deleted", filesPending: false });
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});

test("useDeleteRun prevents window unload only while a deletion run is active", async () => {
  let release;
  let started;
  const inFlight = new Promise((resolve) => {
    started = resolve;
  });
  let runner = null;

  function Probe() {
    const api = useDeleteRun(async () => {
      started();
      await new Promise((resolve) => {
        release = resolve;
      });
      return { kind: "deleted", filesPending: false };
    });
    runner = api;
    return h("div", null, api.running ? "running" : "idle");
  }

  function fireBeforeUnload() {
    let prevented = false;
    globalThis.window.dispatchEvent({
      type: "beforeunload",
      preventDefault() {
        prevented = true;
      },
    });
    return prevented;
  }

  const view = mount(Probe, {});
  try {
    assert.equal(fireBeforeUnload(), false);

    const runPromise = runner.start([{ id: "1", label: "Mục 1", revision: 1 }]);
    await inFlight;
    await view.flush();
    assert.equal(runner.running, true);
    assert.equal(fireBeforeUnload(), true);

    release();
    await runPromise;
    await view.flush();
    assert.equal(runner.running, false);
    assert.equal(fireBeforeUnload(), false);
  } finally {
    release?.();
    view.unmount();
  }
});

test("advance passes retried=true only when resuming an interrupted target", async () => {
  const calls = [];
  let failSecond = true;
  const first = await advance(
    newRun(targets),
    async (target, retried) => {
      calls.push({ id: target.id, retried });
      if (target.id === "2" && failSecond) {
        failSecond = false;
        return { kind: "interrupted", reason: "Mất phản hồi." };
      }
      return { kind: "deleted", filesPending: false };
    },
    () => false,
    () => {},
  );
  assert.equal(first.position, 1);
  assert.equal(first.interruption, "Mất phản hồi.");
  assert.deepEqual(calls, [
    { id: "1", retried: false },
    { id: "2", retried: false },
  ]);

  const resumed = await advance(
    first,
    async (target, retried) => {
      calls.push({ id: target.id, retried });
      return { kind: "deleted", filesPending: false };
    },
    () => false,
    () => {},
  );
  assert.equal(finished(resumed), true);
  assert.deepEqual(calls, [
    { id: "1", retried: false },
    { id: "2", retried: false },
    { id: "2", retried: true },
    { id: "3", retried: false },
  ]);

  // Stopping cleanly (no interruption) keeps retried=false on the next target.
  let stop = false;
  const stoppedCalls = [];
  const paused = await advance(
    newRun(targets),
    async (target, retried) => {
      stoppedCalls.push({ id: target.id, retried });
      if (target.id === "1") stop = true;
      return { kind: "deleted", filesPending: false };
    },
    () => stop,
    () => {},
  );
  assert.equal(paused.stopped, true);
  assert.equal(paused.interruption, null);

  await advance(
    paused,
    async (target, retried) => {
      stoppedCalls.push({ id: target.id, retried });
      return { kind: "deleted", filesPending: false };
    },
    () => false,
    () => {},
  );
  assert.deepEqual(stoppedCalls, [
    { id: "1", retried: false },
    { id: "2", retried: false },
    { id: "3", retried: false },
  ]);
});

test("nguoi-8: removeCandidate checks erasure/due files_pending only on a retried 404", async () => {
  const target = { id: "c1", label: "Nguyễn A", revision: 3 };
  const makeSession = (dueReply) => {
    const getPaths = [];
    const session = {
      client: () => ({
        POST: async () => ({
          response: { ok: false, status: 404 },
          error: { code: "CANDIDATE_NOT_FOUND", message: "Không thấy." },
        }),
        GET: async (apiPath) => {
          getPaths.push(apiPath);
          return dueReply;
        },
      }),
    };
    return { session, getPaths };
  };

  // First-try 404 does not query /staff/v1/erasure/due.
  {
    const { session, getPaths } = makeSession({
      response: { ok: true, status: 200 },
      data: { items: [], total: 0, files_pending: 2 },
    });
    assert.deepEqual(await removeCandidate(session, target), {
      kind: "deleted",
      filesPending: false,
    });
    assert.deepEqual(getPaths, []);
  }

  // Retried 404 with files_pending > 0 reports filesPending: true.
  {
    const { session, getPaths } = makeSession({
      response: { ok: true, status: 200 },
      data: { items: [], total: 0, files_pending: 2 },
    });
    assert.deepEqual(await removeCandidate(session, target, undefined, true), {
      kind: "deleted",
      filesPending: true,
    });
    assert.deepEqual(getPaths, ["/staff/v1/erasure/due"]);
  }

  // Retried 404 with files_pending === 0 reports filesPending: false.
  {
    const { session, getPaths } = makeSession({
      response: { ok: true, status: 200 },
      data: { items: [], total: 0, files_pending: 0 },
    });
    assert.deepEqual(await removeCandidate(session, target, undefined, true), {
      kind: "deleted",
      filesPending: false,
    });
    assert.deepEqual(getPaths, ["/staff/v1/erasure/due"]);
  }

  // Retried 404 when /staff/v1/erasure/due fails conservatively reports filesPending: true.
  {
    const { session, getPaths } = makeSession({
      response: { ok: false, status: 503 },
      error: { code: "DATABASE_UNAVAILABLE", message: "Mất kết nối." },
    });
    assert.deepEqual(await removeCandidate(session, target, undefined, true), {
      kind: "deleted",
      filesPending: true,
    });
    assert.deepEqual(getPaths, ["/staff/v1/erasure/due"]);
  }
});
