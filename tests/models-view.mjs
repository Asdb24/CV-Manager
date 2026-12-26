// The model pack as the settings screen words it, and the calls it makes to the desktop shell
// (a fake window.__TAURI__ stands in for it).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

const { ModelsDevice } = loadTsxModule(
  "apps/desktop/src/settings/models-device.tsx",
);

const {
  doneMessage,
  doneOutcome,
  errorSuggestsImport,
  gigabytes,
  modelDisplayName,
  modelMessage,
  modelsAvailable,
  modelsClient,
  percent,
  progressLabel,
  progressShare,
  remainingBytes,
  roleLabel,
  scanLabel,
  scanMessage,
  stateLabel,
  verifiedMessage,
  withKnownDamage,
  MODEL_MESSAGES,
} = loadTsxModule("apps/desktop/src/settings/models.ts");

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
  assert.equal(stateLabel(item({ state: "ready" })), "Đã cài");
  assert.equal(stateLabel(item({ state: "ready" }), true), "Đã cài");
  assert.equal(stateLabel(item({})), "Chưa cài");
  assert.equal(
    stateLabel(item({}), true),
    "Có trên máy, chưa đưa vào phần mềm",
  );
  assert.equal(
    stateLabel(item({ partial_bytes: 1_370_468_944 }), true),
    "Có trên máy, chưa đưa vào phần mềm",
  );
  assert.equal(
    stateLabel(item({ partial_bytes: 1_370_468_944 })),
    "Tải dở 50%",
  );
  assert.equal(
    stateLabel(item({ state: "damaged" })),
    "Tệp hỏng, cần tải hoặc nhập lại",
  );
  assert.equal(
    stateLabel(item({ state: "damaged" }), true),
    "Tệp hỏng, cần tải hoặc nhập lại",
  );
  assert.equal(percent(1, 3), 33);
  assert.equal(percent(5, 0), 0);
  assert.equal(percent(9, 3), 100);
  assert.equal(roleLabel("ai1"), "AI đọc CV");
  assert.equal(roleLabel("ai2"), "AI đề xuất điểm");
  assert.equal(roleLabel("other"), "other");
  assert.equal(modelDisplayName("ai1"), "Qwen3.5 4B");
  assert.equal(modelDisplayName("ai2"), "LiquidAI d1 3B");
  assert.equal(modelDisplayName("other"), null);
  assert.equal(errorSuggestsImport("MODEL_NOT_AVAILABLE"), true);
  assert.equal(errorSuggestsImport("MODEL_SOURCE_INVALID"), true);
  assert.equal(errorSuggestsImport("MODEL_DOWNLOAD_FAILED"), false);
  assert.equal(errorSuggestsImport(null), false);
  assert.match(
    doneMessage({
      folder: "C:/data/models",
      device: null,
      models: [item({ state: "missing" })],
    }),
    /Tải AI về/u,
  );
  assert.match(MODEL_MESSAGES.MODEL_DOWNLOAD_FAILED, /Tải AI về/u);
});

test("scan progress and outcomes read as clear Vietnamese", () => {
  assert.equal(
    scanLabel({ place: "D:\\", folders: 12, found: 0 }),
    "Đang quét ổ D:…",
  );
  assert.equal(
    scanLabel({ place: "C:\\", folders: 0, found: 1 }),
    "Đang quét ổ C:…",
  );
  assert.equal(
    scanLabel({ place: "E:", folders: 4, found: 0 }),
    "Đang quét ổ E:…",
  );
  assert.equal(scanMessage(2, 2), "Đã tìm thấy đủ mô hình trên máy.");
  assert.equal(scanMessage(1, 1), "Đã tìm thấy đủ mô hình trên máy.");
  assert.equal(
    scanMessage(1, 2),
    "Tìm thấy 1 trong 2 mô hình còn cần. Phần còn lại cần tải về hoặc nhập.",
  );
  assert.equal(
    scanMessage(0, 2),
    "Không thấy mô hình nào trên các ổ đĩa của máy.",
  );
  assert.equal(
    scanMessage(0, 1),
    "Không thấy mô hình nào trên các ổ đĩa của máy.",
  );
});

test("what is left to download counts partial files", () => {
  const status = {
    folder: "C:/data/models",
    device: null,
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
    device: null,
    models: states.map((state, index) =>
      item({ role: `ai${String(index + 1)}`, state }),
    ),
  });
  assert.match(verifiedMessage(status(["ready", "damaged"])), /1 tệp hỏng/u);
  assert.match(verifiedMessage(status(["ready", "damaged"])), /Tải AI về/u);
  assert.match(verifiedMessage(status(["ready", "ready"])), /nguyên vẹn/u);
  assert.match(verifiedMessage(status(["ready", "missing"])), /thiếu/u);
});

test("a file a check found damaged stays damaged only while its identity is unchanged", () => {
  const reset = () =>
    withKnownDamage({ folder: "", device: null, models: [] }, true);
  const makeStatus = (ai1, ai2) => ({
    folder: "C:/data/models",
    device: null,
    models: [
      item({ role: "ai1", file: "a.gguf", ...ai1 }),
      item({ role: "ai2", file: "b.gguf", ...ai2 }),
    ],
  });
  reset();
  try {
    const checked = makeStatus(
      { state: "damaged", modified_ns: "1700000000000000100" },
      { state: "damaged", modified_ns: "1700000000000000200" },
    );
    assert.deepEqual(withKnownDamage(checked, true), checked);
    // The quick status compares sizes only: unchanged files keep their damaged state.
    assert.deepEqual(
      withKnownDamage(
        makeStatus(
          { state: "ready", modified_ns: "1700000000000000100" },
          { state: "ready", modified_ns: "1700000000000000200" },
        ),
        false,
      ).models.map((m) => m.state),
      ["damaged", "damaged"],
    );
    // Replacing a.gguf changes its modified_ns so it clears on its own while untouched b.gguf stays damaged.
    assert.deepEqual(
      withKnownDamage(
        makeStatus(
          { state: "ready", modified_ns: "1700000005000000900" },
          { state: "ready", modified_ns: "1700000000000000200" },
        ),
        false,
      ).models.map((m) => m.state),
      ["ready", "damaged"],
    );
    // Once cleared, a.gguf stays cleared while untouched b.gguf remains damaged.
    assert.deepEqual(
      withKnownDamage(
        makeStatus(
          { state: "ready", modified_ns: "1700000000000000100" },
          { state: "ready", modified_ns: "1700000000000000200" },
        ),
        false,
      ).models.map((m) => m.state),
      ["ready", "damaged"],
    );
    // A later check that finds nothing clears what an earlier one found.
    withKnownDamage(
      makeStatus(
        { state: "ready", modified_ns: "1700000005000000900" },
        { state: "ready", modified_ns: "1700000000000000200" },
      ),
      true,
    );
    assert.deepEqual(
      withKnownDamage(
        makeStatus(
          { state: "ready", modified_ns: "1700000005000000900" },
          { state: "ready", modified_ns: "1700000000000000200" },
        ),
        false,
      ).models.map((m) => m.state),
      ["ready", "ready"],
    );
    assert.deepEqual(
      doneOutcome(
        { ok: false, code: "MODEL_DIGEST_MISMATCH", result: null },
        null,
        true,
      ),
      {
        message:
          "Tệp tìm thấy không khớp mã kiểm tra nên không dùng được. Hãy tải về.",
        dropFound: true,
      },
    );
    assert.deepEqual(
      doneOutcome(
        { ok: false, code: "MODEL_DOWNLOAD_FAILED", result: null },
        null,
        false,
      ),
      {
        message: MODEL_MESSAGES.MODEL_DOWNLOAD_FAILED,
        dropFound: false,
      },
    );
  } finally {
    reset();
  }
});

// Codes of the desktop shell (src-tauri/src/models.rs).
const SHELL = [
  "MODEL_SOURCE_INVALID",
  "MODELS_BUSY",
  "MODELS_CANCELLED",
  "MODELS_SCAN_BUSY",
  "MODELS_SCAN_CANCELLED",
];

test("every code the runtime can report has a Vietnamese explanation", () => {
  const source = readFileSync(
    new URL("../apps/api/src/cv_api/standalone/models.py", import.meta.url),
    "utf8",
  );
  const raised = new Set(
    [...source.matchAll(/"(MODEL_[A-Z_]+)"/gu)].map((match) => match[1]),
  );
  for (const code of ["MODEL_DISK_FULL", "MODEL_SOURCE_UNREADABLE"])
    assert.ok(raised.has(code), code);
  for (const code of [...raised, ...SHELL]) {
    assert.ok(Object.hasOwn(MODEL_MESSAGES, code), `${code} has no text`);
    assert.equal(modelMessage(code), MODEL_MESSAGES[code]);
  }
  // The stick pulled out is not told as a lost connection, nor a full drive as either.
  assert.match(modelMessage("MODEL_SOURCE_INVALID"), /đủ đường dẫn/u);
  assert.doesNotMatch(modelMessage("MODEL_SOURCE_INVALID"), /!/u);
  assert.match(modelMessage("MODEL_SOURCE_UNREADABLE"), /USB/u);
  assert.match(modelMessage("MODEL_DISK_FULL"), /không đủ chỗ/u);
  assert.match(modelMessage("MODEL_FILE_IN_USE"), /kiểm tra.*thay/u);
  assert.equal(modelMessage("MODELS_SCAN_BUSY"), "Đang quét máy rồi.");
  assert.equal(modelMessage("MODELS_SCAN_CANCELLED"), "Đã dừng quét.");
  assert.match(modelMessage("SOMETHING_NEW"), /SOMETHING_NEW/u);
});

test("without the desktop shell there is no model panel", async () => {
  delete globalThis.__TAURI__;
  assert.equal(modelsAvailable(), false);
  await assert.rejects(modelsClient.status(), /MODELS_UNAVAILABLE/u);
  await assert.rejects(modelsClient.scan(), /MODELS_UNAVAILABLE/u);
  await assert.rejects(modelsClient.cancelScan(), /MODELS_UNAVAILABLE/u);
  await assert.rejects(
    modelsClient.importFiles([{ role: "ai1", path: "D:\\a.gguf" }]),
    /MODELS_UNAVAILABLE/u,
  );
  await assert.rejects(
    modelsClient.pickFolder("Chọn thư mục chứa mô hình AI"),
    /FOLDER_UNAVAILABLE/u,
  );
  const stop = await modelsClient.listenScan(
    () => undefined,
    () => undefined,
  );
  stop();
});

test("the calls and events go through the shell", async () => {
  const calls = [];
  const handlers = {};
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command, args) => {
        calls.push([command, args]);
        if (command === "models_import") throw "MODEL_SOURCE_NOT_FOUND";
        if (command === "pick_folder") return "  E:\\CV-Manager-models  ";
        return null;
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
    await assert.rejects(
      modelsClient.importFrom("F:\\nowhere"),
      /MODEL_SOURCE_NOT_FOUND/u,
    );
    await modelsClient.status(true);
    await modelsClient.scan();
    await modelsClient.cancelScan();
    await modelsClient.importFiles([
      { role: "ai1", path: "D:\\dir=1\\alpha.gguf" },
      { role: "ai2", path: "E:\\beta.gguf" },
    ]);
    await modelsClient.download();
    await modelsClient.cancel();
    assert.equal(
      await modelsClient.pickFolder("Chọn thư mục chứa mô hình AI"),
      "E:\\CV-Manager-models",
    );
    assert.deepEqual(calls, [
      ["models_import", { folder: "F:\\nowhere" }],
      ["models_status", { verify: true }],
      ["models_scan", undefined],
      ["models_scan_cancel", undefined],
      [
        "models_import_files",
        {
          files: {
            ai1: "D:\\dir=1\\alpha.gguf",
            ai2: "E:\\beta.gguf",
          },
        },
      ],
      ["models_download", undefined],
      ["models_cancel", undefined],
      ["pick_folder", { title: "Chọn thư mục chứa mô hình AI" }],
    ]);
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

    const scanSeen = [];
    const stopScan = await modelsClient.listenScan(
      (progress) =>
        scanSeen.push([
          "scan-progress",
          progress.place,
          progress.folders,
          progress.found,
        ]),
      (done) =>
        scanSeen.push(["scan-done", done.ok, done.result?.found.length]),
    );
    handlers["models-scan-progress"]({
      payload: { place: "D:\\", folders: 42, found: 1 },
    });
    handlers["models-scan-done"]({
      payload: {
        ok: true,
        code: null,
        result: {
          found: [{ role: "ai1", path: "D:\\a.gguf" }],
          folders: 100,
        },
      },
    });
    assert.deepEqual(scanSeen, [
      ["scan-progress", "D:\\", 42, 1],
      ["scan-done", true, 1],
    ]);
    stopScan();
    assert.deepEqual(Object.keys(handlers), []);
  } finally {
    delete globalThis.__TAURI__;
  }
});

test("every failure of the shell's calls and of the model commands has a sentence", () => {
  for (const code of [
    "MODELS_FORBIDDEN",
    "MODELS_UNAVAILABLE",
    "MODELS_FAILED",
    "PAYLOAD_INCOMPLETE",
    "INTERNAL_ERROR",
  ])
    assert.doesNotMatch(modelMessage(code), /[A-Z_]{4,}/u, code);
});

test("ModelsDevice renders the exact plain-Vietnamese sentence for each state", () => {
  const defaultText =
    "Phần mềm tự dùng card đồ họa để chạy AI nhanh hơn nếu máy có card phù hợp. Nếu không, AI chạy bằng bộ xử lý của máy.";
  const cpuText =
    "Lần chấm CV gần nhất, AI chạy bằng bộ xử lý của máy. Kết quả vẫn dùng bình thường, chỉ chậm hơn.";

  const defaultView = mount(ModelsDevice, { device: null });
  try {
    assert.equal(defaultView.text(), defaultText);
    assert.doesNotMatch(
      defaultView.text(),
      /\b(?:CPU|GPU|Vulkan|CUDA|driver)\b/iu,
    );
  } finally {
    defaultView.unmount();
  }

  const cpuView = mount(ModelsDevice, {
    device: { backend: "cpu", name: null },
  });
  try {
    assert.equal(cpuView.text(), cpuText);
    assert.doesNotMatch(cpuView.text(), /\b(?:CPU|GPU|Vulkan|CUDA|driver)\b/iu);
  } finally {
    cpuView.unmount();
  }

  for (const device of [
    { backend: "vulkan", name: "AMD Radeon 780M" },
    { backend: "cuda", name: "NVIDIA GeForce RTX 4060" },
  ]) {
    const cardView = mount(ModelsDevice, { device });
    try {
      assert.equal(
        cardView.text(),
        `Lần chấm CV gần nhất, AI chạy bằng card đồ họa ${device.name}.`,
      );
      assert.doesNotMatch(
        cardView.text().replace(device.name, ""),
        /\b(?:CPU|GPU|Vulkan|CUDA|driver)\b/iu,
      );
    } finally {
      cardView.unmount();
    }
  }
});
