// The model pack as the settings screen words it, and the calls it makes to the desktop shell
// (a fake window.__TAURI__ stands in for it).
import assert from "node:assert/strict";
import test from "node:test";
import {
  forgetDamage,
  gigabytes,
  modelMessage,
  modelsAvailable,
  modelsClient,
  percent,
  progressLabel,
  progressShare,
  remainingBytes,
  roleLabel,
  stateLabel,
  verifiedMessage,
  withKnownDamage,
  MODEL_MESSAGES,
} from "../apps/desktop/src/settings/models.ts";

const item = (overrides) => ({
  role: "ai1",
  file: "Qwen3.5-4B-Q4_K_M.gguf",
  bytes: 2_740_937_888,
  repo: "unsloth/Qwen3.5-4B-GGUF",
  revision: "e87f1764",
  license: "Apache-2.0",
  state: "missing",
  partial_bytes: 0,
  ...overrides,
});

test("sizes, states and progress read as a person would say them", () => {
  assert.equal(gigabytes(2_740_937_888), "2,74 GB");
  assert.equal(stateLabel(item({ state: "ready" })), "Đã có");
  assert.equal(stateLabel(item({})), "Chưa có");
  assert.equal(
    stateLabel(item({ partial_bytes: 1_370_468_944 })),
    "Tải dở 50%",
  );
  assert.match(stateLabel(item({ state: "damaged" })), /hỏng/u);
  assert.equal(percent(1, 3), 33);
  assert.equal(percent(5, 0), 0);
  assert.equal(percent(9, 3), 100);
  assert.match(roleLabel("ai2"), /AI 2/u);
  assert.equal(roleLabel("other"), "other");
});

test("what is left to download counts partial files", () => {
  const status = {
    folder: "C:/data/models",
    models: [
      item({ state: "ready" }),
      item({ role: "ai2", bytes: 1000, partial_bytes: 400 }),
    ],
  };
  assert.equal(remainingBytes(status), 600);
});

test("a check of the files in place reads apart from a transfer", () => {
  // The live line changes per file and stage only; the share is shown apart, not read out.
  assert.equal(
    progressLabel({ file: "a.gguf", done: 1, total: 4 }),
    "Đang nhận tệp a.gguf…",
  );
  assert.equal(
    progressLabel({ file: "a.gguf", done: 3, total: 4 }),
    progressLabel({ file: "a.gguf", done: 1, total: 4 }),
  );
  assert.equal(
    progressLabel({ file: "a.gguf", done: 2, total: 4, stage: "verify" }),
    "Đang kiểm tra a.gguf…",
  );
  assert.equal(progressShare({ file: "a.gguf", done: 1, total: 4 }), "25%");
  assert.equal(
    progressShare({ file: "a.gguf", done: 2, total: 4, stage: "verify" }),
    "50%",
  );
  const status = (states) => ({
    folder: "C:/data/models",
    models: states.map((state, index) =>
      item({ role: `ai${String(index + 1)}`, state }),
    ),
  });
  assert.match(verifiedMessage(status(["ready", "damaged"])), /1 tệp hỏng/u);
  assert.match(verifiedMessage(status(["ready", "ready"])), /nguyên vẹn/u);
  assert.match(verifiedMessage(status(["ready", "missing"])), /thiếu/u);
});

test("a file a check found damaged stays damaged until a repair succeeds", () => {
  const quick = () => ({
    folder: "C:/data/models",
    models: [
      item({ state: "ready" }),
      item({ role: "ai2", file: "b.gguf", state: "ready" }),
    ],
  });
  const checked = {
    folder: "C:/data/models",
    models: [
      item({ state: "ready" }),
      item({ role: "ai2", file: "b.gguf", state: "damaged" }),
    ],
  };
  forgetDamage();
  assert.deepEqual(withKnownDamage(checked, true), checked);
  // The quick status compares sizes only and would say "ready" again.
  assert.deepEqual(
    withKnownDamage(quick(), false).models.map((m) => m.state),
    ["ready", "damaged"],
  );
  forgetDamage();
  assert.deepEqual(
    withKnownDamage(quick(), false).models.map((m) => m.state),
    ["ready", "ready"],
  );
  // A later check that finds nothing clears what an earlier one found.
  withKnownDamage(checked, true);
  withKnownDamage(quick(), true);
  assert.deepEqual(
    withKnownDamage(quick(), false).models.map((m) => m.state),
    ["ready", "ready"],
  );
});

test("every code the runtime can report has a Vietnamese explanation", () => {
  for (const code of [
    "MODEL_DISK_FULL",
    "MODEL_NOT_AVAILABLE",
    "MODEL_DOWNLOAD_FAILED",
    "MODEL_DIGEST_MISMATCH",
    "MODEL_REDIRECT_REFUSED",
    "MODEL_SOURCE_NOT_FOUND",
    "MODEL_SOURCE_WRONG_SIZE",
    "MODEL_FILE_IN_USE",
    "MODELS_BUSY",
    "MODELS_CANCELLED",
  ])
    assert.equal(modelMessage(code), MODEL_MESSAGES[code]);
  assert.match(modelMessage("SOMETHING_NEW"), /SOMETHING_NEW/u);
});

test("without the desktop shell there is no model panel", async () => {
  delete globalThis.__TAURI__;
  assert.equal(modelsAvailable(), false);
  await assert.rejects(modelsClient.status(), /MODELS_UNAVAILABLE/u);
});

test("the calls and events go through the shell", async () => {
  const calls = [];
  const handlers = {};
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command, args) => {
        calls.push([command, args]);
        if (command === "models_import") throw "MODEL_SOURCE_NOT_FOUND";
        return command === "models_find"
          ? { packs: ["E:\\CV-Manager-models"] }
          : null;
      },
    },
    event: {
      listen: async (name, handler) => {
        handlers[name] = handler;
        return () => {
          delete handlers[name];
        };
      },
    },
  };
  try {
    assert.equal(modelsAvailable(), true);
    assert.deepEqual(await modelsClient.find(), {
      packs: ["E:\\CV-Manager-models"],
    });
    await assert.rejects(
      modelsClient.importFrom("F:\\nowhere"),
      /MODEL_SOURCE_NOT_FOUND/u,
    );
    await modelsClient.status(true);
    assert.deepEqual(
      calls.map(([c]) => c),
      ["models_find", "models_import", "models_status"],
    );
    assert.deepEqual(calls[1][1], { folder: "F:\\nowhere" });
    assert.deepEqual(calls[2][1], { verify: true });
    const seen = [];
    const stop = await modelsClient.listen(
      (progress) => seen.push(["progress", progress.done]),
      (done) => seen.push(["done", done.ok]),
    );
    handlers["models-progress"]({ payload: { file: "a", done: 5, total: 10 } });
    handlers["models-done"]({
      payload: { ok: true, code: null, result: null },
    });
    assert.deepEqual(seen, [
      ["progress", 5],
      ["done", true],
    ]);
    stop();
    assert.deepEqual(Object.keys(handlers), []);
  } finally {
    delete globalThis.__TAURI__;
  }
});
