// First-run AI models screen, drive scan inside ModelsPanel, and FirstRunSetup handoff.
import assert from "node:assert/strict";
import test from "node:test";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

const { FirstRunModels } = loadTsxModule(
  "apps/desktop/src/companies/first-run-models.tsx",
);
const { FirstRunSetup } = loadTsxModule("apps/desktop/src/companies/setup.tsx");
const { ModelsPanel } = loadTsxModule(
  "apps/desktop/src/settings/models-panel.tsx",
);
const { markFoundImport, withKnownDamage } = loadTsxModule(
  "apps/desktop/src/settings/models.ts",
);

// The shell numbers the jobs it runs: every end told here is that of a later one.
let runs = 0;
const nextRun = () => (runs += 1);

function resetModelState() {
  withKnownDamage({ folder: "", device: null, models: [] }, true);
  markFoundImport(false);
}

function modelItem(overrides = {}) {
  return {
    role: "ai1",
    file: "Qwen3.5-4B-Q4_K_M.gguf",
    bytes: 2_740_937_888,
    repo: "unsloth/Qwen3.5-4B-GGUF",
    revision: "e87f1764",
    license: "Apache-2.0",
    state: "missing",
    partial_bytes: 0,
    ...overrides,
  };
}

function twoModels(ai1State = "missing", ai2State = "missing", busy = false) {
  return {
    folder: "C:\\data\\models",
    device: null,
    busy,
    models: [
      modelItem({ role: "ai1", state: ai1State }),
      modelItem({
        role: "ai2",
        file: "d1-3B-Q8_0.gguf",
        bytes: 2_874_781_280,
        repo: "LiquidAI/d1-3B-GGUF",
        revision: "bb1e436e",
        license: "lfm1.0",
        state: ai2State,
      }),
    ],
  };
}

function installTauri({ status = twoModels(), onInvoke } = {}) {
  resetModelState();
  const calls = [];
  const handlers = new Map();
  let currentStatus = status;

  globalThis.__TAURI__ = {
    core: {
      invoke: async (command, args) => {
        calls.push([command, args]);
        if (onInvoke) return onInvoke(command, args);
        if (command === "models_status") return currentStatus;
        return null;
      },
    },
    event: {
      listen: async (name, handler) => {
        const set = handlers.get(name) ?? new Set();
        set.add(handler);
        handlers.set(name, set);
        return () => {
          set.delete(handler);
          if (set.size === 0) handlers.delete(name);
        };
      },
    },
  };

  return {
    calls,
    setStatus(next) {
      currentStatus = next;
    },
    emit(name, payload) {
      const set = handlers.get(name);
      if (!set) return;
      for (const fn of [...set]) fn({ payload });
    },
    listenerCount() {
      let count = 0;
      for (const set of handlers.values()) count += set.size;
      return count;
    },
    commandCalls(command) {
      return calls.filter(([name]) => name === command);
    },
    cleanup() {
      delete globalThis.__TAURI__;
      resetModelState();
    },
  };
}

const findButton = (view, label) =>
  view.find((n) => n.type === "button" && n.text() === label);

const findButtonContaining = (view, part) =>
  view.find((n) => n.type === "button" && n.text().includes(part));

async function settle(view) {
  for (let i = 0; i < 6; i++) await view.flush();
}

async function openDetails(view) {
  const toggle = findButton(view, "Cách khác và chi tiết");
  assert.ok(toggle, "missing fold button Cách khác và chi tiết");
  if (toggle.props["aria-expanded"] !== true) {
    toggle.props.onClick();
    await view.flush();
  }
}

test("opening FirstRunModels checks status without starting a download or import and offers Dùng ngay, thêm AI sau", async () => {
  const tauri = installTauri({ status: twoModels() });
  const view = mount(FirstRunModels, { onContinue: () => {} });
  try {
    await view.waitFor(() => view.find((n) => n.type === "ul") !== null);
    await settle(view);
    const heading = view.find((n) => n.type === "h1");
    assert.equal(heading?.text(), "Thêm AI đề xuất điểm");
    assert.equal(heading?.props.tabIndex, -1);
    assert.equal(globalThis.document.activeElement, heading);
    assert.equal(tauri.commandCalls("models_status").length, 1);
    assert.equal(tauri.commandCalls("models_download").length, 0);
    assert.equal(tauri.commandCalls("models_import").length, 0);
    assert.equal(tauri.commandCalls("models_import_files").length, 0);
    const later = findButton(view, "Dùng ngay, thêm AI sau");
    assert.ok(later);
    assert.equal(later.props["data-variant"], "outline");
    assert.match(view.text(), /Phần mềm đã sẵn sàng để chấm tay\./u);
    assert.match(view.text(), /Có thể thêm sau ở Cài đặt > Mô hình AI\./u);
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("clicking Dùng ngay, thêm AI sau invokes onContinue once without calling models_cancel", async () => {
  const tauri = installTauri({ status: twoModels() });
  let continued = 0;
  const view = mount(FirstRunModels, {
    onContinue: () => {
      continued += 1;
    },
  });
  try {
    await view.waitFor(() => view.find((n) => n.type === "ul") !== null);
    const later = findButton(view, "Dùng ngay, thêm AI sau");
    assert.ok(later);
    later.props.onClick();
    await settle(view);
    assert.equal(continued, 1);
    assert.equal(tauri.commandCalls("models_cancel").length, 0);
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("leaving during download keeps the job running, calls onContinue, and cleans up listeners", async () => {
  const tauri = installTauri({ status: twoModels() });
  let continued = 0;
  const view = mount(FirstRunModels, {
    onContinue: () => {
      continued += 1;
    },
  });
  try {
    await view.waitFor(() => {
      const btn = findButtonContaining(view, "Tải AI về");
      return btn !== null && !btn.props.disabled;
    });
    findButtonContaining(view, "Tải AI về").props.onClick();
    await view.waitFor(
      () => findButton(view, "Vào phần mềm, tiếp tục chạy nền") !== null,
    );
    assert.equal(tauri.commandCalls("models_download").length, 1);
    tauri.emit("models-progress", {
      file: "Qwen3.5-4B-Q4_K_M.gguf",
      done: 1_370_468_944,
      total: 2_740_937_888,
    });
    await view.waitFor(() => view.text().includes("50%"));
    assert.ok(view.find((n) => n.props.role === "progressbar"));
    const leaveBtn = findButton(view, "Vào phần mềm, tiếp tục chạy nền");
    assert.ok(leaveBtn);
    assert.match(view.text(), /Giữ ứng dụng mở cho tới khi xong\./u);
    leaveBtn.props.onClick();
    view.unmount();
    assert.equal(continued, 1);
    assert.equal(tauri.commandCalls("models_cancel").length, 0);
    assert.equal(tauri.listenerCount(), 0);
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("receiving models-done with both models ready switches the leave button to Bắt đầu sử dụng", async () => {
  const tauri = installTauri({ status: twoModels() });
  const view = mount(FirstRunModels, { onContinue: () => {} });
  try {
    await view.waitFor(() => view.find((n) => n.type === "ul") !== null);
    findButtonContaining(view, "Tải AI về").props.onClick();
    await view.waitFor(
      () => findButton(view, "Vào phần mềm, tiếp tục chạy nền") !== null,
    );
    tauri.emit("models-done", {
      run: nextRun(),
      ok: true,
      code: null,
      result: twoModels("ready", "ready"),
    });
    await view.waitFor(() => findButton(view, "Bắt đầu sử dụng") !== null);
    const startBtn = findButton(view, "Bắt đầu sử dụng");
    assert.equal(startBtn.props["data-variant"], "default");
    assert.match(view.text(), /Hai mô hình AI đã có trên máy này\./u);
    assert.doesNotMatch(view.text(), /Có thể thêm sau ở Cài đặt/u);
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("MODEL_DOWNLOAD_FAILED shows Vietnamese error text and leaves the exit button clickable", async () => {
  const tauri = installTauri({ status: twoModels() });
  let continued = 0;
  const view = mount(FirstRunModels, {
    onContinue: () => {
      continued += 1;
    },
  });
  try {
    await view.waitFor(() => view.find((n) => n.type === "ul") !== null);
    findButtonContaining(view, "Tải AI về").props.onClick();
    await view.waitFor(
      () => findButton(view, "Vào phần mềm, tiếp tục chạy nền") !== null,
    );
    tauri.emit("models-done", {
      run: nextRun(),
      ok: false,
      code: "MODEL_DOWNLOAD_FAILED",
      result: null,
    });
    await view.waitFor(() => view.text().includes("Mất kết nối khi tải"));
    const statusRegion = view.find((n) => n.props.role === "status");
    assert.match(statusRegion.text(), /Mất kết nối khi tải/u);
    const later = findButton(view, "Dùng ngay, thêm AI sau");
    assert.ok(later);
    assert.ok(!later.props.disabled);
    later.props.onClick();
    assert.equal(continued, 1);
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("autoScan runs once only when missing models exist, and Settings waits for the button", async () => {
  // Missing models on FirstRunModels: scans automatically once.
  const tauriMissing = installTauri({ status: twoModels() });
  const missingView = mount(FirstRunModels, { onContinue: () => {} });
  try {
    await missingView.waitFor(() =>
      missingView.text().includes("Đang quét các ổ đĩa…"),
    );
    await settle(missingView);
    assert.equal(tauriMissing.commandCalls("models_scan").length, 1);
    await openDetails(missingView);
    assert.ok(findButton(missingView, "Dừng quét"));
  } finally {
    missingView.unmount();
    tauriMissing.cleanup();
  }

  // All models ready on FirstRunModels: does not scan and hides the scan button.
  const tauriReady = installTauri({ status: twoModels("ready", "ready") });
  const readyView = mount(FirstRunModels, { onContinue: () => {} });
  try {
    await readyView.waitFor(() => findButton(readyView, "Bắt đầu sử dụng"));
    await settle(readyView);
    assert.equal(tauriReady.commandCalls("models_scan").length, 0);
    await openDetails(readyView);
    assert.equal(findButton(readyView, "Quét máy tìm mô hình"), null);
    assert.equal(findButton(readyView, "Dừng quét"), null);
  } finally {
    readyView.unmount();
    tauriReady.cleanup();
  }

  // Damaged (not missing) models: scan skips exact-size files, no autoScan, and fold opens by itself.
  const tauriDamaged = installTauri({ status: twoModels("ready", "damaged") });
  const damagedView = mount(FirstRunModels, { onContinue: () => {} });
  try {
    await damagedView.waitFor(
      () => damagedView.find((n) => n.type === "ul") !== null,
    );
    await settle(damagedView);
    assert.equal(tauriDamaged.commandCalls("models_scan").length, 0);
    assert.equal(
      findButton(damagedView, "Cách khác và chi tiết")?.props["aria-expanded"],
      true,
    );
    assert.equal(findButton(damagedView, "Quét máy tìm mô hình"), null);
  } finally {
    damagedView.unmount();
    tauriDamaged.cleanup();
  }

  // Settings ModelsPanel (no autoScan): does not scan until clicked inside the fold.
  const tauriSettings = installTauri({ status: twoModels() });
  const settingsView = mount(ModelsPanel, {});
  try {
    await settingsView.waitFor(
      () => settingsView.find((n) => n.type === "ul") !== null,
    );
    await settle(settingsView);
    assert.equal(tauriSettings.commandCalls("models_scan").length, 0);
    assert.equal(findButton(settingsView, "Quét máy tìm mô hình"), null);
    await openDetails(settingsView);
    findButton(settingsView, "Quét máy tìm mô hình").props.onClick();
    await settingsView.waitFor(() => findButton(settingsView, "Dừng quét"));
    assert.equal(tauriSettings.commandCalls("models_scan").length, 1);
  } finally {
    settingsView.unmount();
    tauriSettings.cleanup();
  }
});

test("scan finding one model keeps Tải AI về primary, offers Dùng bản có trên máy beside it, and shows path in details fold", async () => {
  const tauri = installTauri({ status: twoModels() });
  const view = mount(FirstRunModels, { onContinue: () => {} });
  const foundPath = "D:\\LMStudio\\Qwen3.5-4B-Q4_K_M.gguf";
  try {
    await view.waitFor(() => view.text().includes("Đang quét các ổ đĩa…"));
    tauri.emit("models-scan-progress", {
      place: "D:\\",
      folders: 12,
      found: 1,
    });
    await view.waitFor(() => view.text().includes("Đang quét ổ D:…"));
    const liveDuringScan = view.find((n) => n.props.role === "status");
    assert.match(liveDuringScan.text(), /Đang quét ổ D:…/u);
    assert.doesNotMatch(liveDuringScan.text(), /12/u);
    assert.match(view.text(), /12 thư mục/u);

    tauri.emit("models-scan-done", {
      ok: true,
      code: null,
      result: { found: [{ role: "ai1", path: foundPath }], folders: 42 },
    });
    await view.waitFor(() => findButton(view, "Dùng bản có trên máy") !== null);
    assert.match(view.text(), /Có trên máy, chưa đưa vào phần mềm/u);
    // Path stays inside the closed details fold until opened.
    assert.equal(
      view.find((n) => n.type === "code" && n.text() === foundPath),
      null,
    );
    assert.match(
      view.find((n) => n.props.role === "status").text(),
      /Tìm thấy 1 trong 2 mô hình còn cần/u,
    );
    // Partial coverage: download stays main action; found file is offered beside it.
    const useBtn = findButton(view, "Dùng bản có trên máy");
    assert.equal(useBtn.props["data-variant"], "outline");
    assert.equal(
      findButtonContaining(view, "Tải AI về").props["data-variant"],
      "default",
    );

    await openDetails(view);
    assert.ok(view.find((n) => n.type === "code" && n.text() === foundPath));

    findButton(view, "Dùng bản có trên máy").props.onClick();
    await view.waitFor(
      () => findButton(view, "Vào phần mềm, tiếp tục chạy nền") !== null,
    );
    assert.deepEqual(tauri.commandCalls("models_import_files"), [
      ["models_import_files", { files: { ai1: foundPath } }],
    ]);

    // Completing the import removes ready models from scan results.
    tauri.emit("models-done", {
      run: nextRun(),
      ok: true,
      code: null,
      result: twoModels("ready", "missing"),
    });
    await view.waitFor(
      () => findButton(view, "Dùng ngay, thêm AI sau") !== null,
    );
    assert.equal(findButton(view, "Dùng bản có trên máy"), null);
    assert.equal(
      view.find((n) => n.type === "code" && n.text() === foundPath),
      null,
    );
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("unmounting while scanning cancels the scan without calling models_cancel", async () => {
  const tauri = installTauri({ status: twoModels() });
  const view = mount(FirstRunModels, { onContinue: () => {} });
  try {
    await view.waitFor(() => view.text().includes("Đang quét các ổ đĩa…"));
    assert.equal(tauri.commandCalls("models_scan").length, 1);
    view.unmount();
    assert.equal(tauri.commandCalls("models_scan_cancel").length, 1);
    assert.equal(tauri.commandCalls("models_cancel").length, 0);
    assert.equal(tauri.listenerCount(), 0);
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("starting a download during scan suppresses Đã dừng quét while manual stop shows it", async () => {
  // Download during scan: shell cancels scan, message must not overwrite download status.
  const tauriDownload = installTauri({ status: twoModels() });
  const downloadView = mount(FirstRunModels, { onContinue: () => {} });
  try {
    await downloadView.waitFor(() =>
      downloadView.text().includes("Đang quét các ổ đĩa…"),
    );
    const downloadBtn = findButtonContaining(downloadView, "Tải AI về");
    assert.ok(downloadBtn && !downloadBtn.props.disabled);
    downloadBtn.props.onClick();
    await downloadView.waitFor(
      () =>
        findButton(downloadView, "Vào phần mềm, tiếp tục chạy nền") !== null,
    );
    tauriDownload.emit("models-scan-done", {
      ok: false,
      code: "MODELS_SCAN_CANCELLED",
      result: null,
    });
    await settle(downloadView);
    assert.doesNotMatch(downloadView.text(), /Đã dừng quét\./u);
    assert.match(
      downloadView.find((n) => n.props.role === "status").text(),
      /Đang chuẩn bị tải hoặc nhập mô hình…/u,
    );
  } finally {
    downloadView.unmount();
    tauriDownload.cleanup();
  }

  // Clicking Dừng quét explicitly inside the details fold: shows Đã dừng quét.
  const tauriStop = installTauri({ status: twoModels() });
  const stopView = mount(FirstRunModels, { onContinue: () => {} });
  try {
    await stopView.waitFor(() =>
      stopView.text().includes("Đang quét các ổ đĩa…"),
    );
    await openDetails(stopView);
    findButton(stopView, "Dừng quét").props.onClick();
    await settle(stopView);
    assert.equal(tauriStop.commandCalls("models_scan_cancel").length, 1);
    tauriStop.emit("models-scan-done", {
      ok: false,
      code: "MODELS_SCAN_CANCELLED",
      result: null,
    });
    await stopView.waitFor(() => stopView.text().includes("Đã dừng quét."));
  } finally {
    stopView.unmount();
    tauriStop.cleanup();
  }
});

test("MODEL_DIGEST_MISMATCH on a found file drops scan results and restores Tải AI về as primary", async () => {
  const tauri = installTauri({ status: twoModels() });
  const view = mount(FirstRunModels, { onContinue: () => {} });
  try {
    await view.waitFor(() => view.text().includes("Đang quét các ổ đĩa…"));
    tauri.emit("models-scan-done", {
      ok: true,
      code: null,
      result: {
        found: [
          { role: "ai1", path: "D:\\broken\\Qwen3.5-4B-Q4_K_M.gguf" },
          { role: "ai2", path: "D:\\broken\\d1-3B-Q8_0.gguf" },
        ],
        folders: 10,
      },
    });
    await view.waitFor(() => findButton(view, "Dùng bản có trên máy") !== null);
    assert.equal(
      findButton(view, "Dùng bản có trên máy").props["data-variant"],
      "default",
    );
    assert.equal(findButtonContaining(view, "Tải AI về"), null);
    findButton(view, "Dùng bản có trên máy").props.onClick();
    await view.waitFor(
      () => findButton(view, "Vào phần mềm, tiếp tục chạy nền") !== null,
    );
    tauri.emit("models-done", {
      run: nextRun(),
      ok: false,
      code: "MODEL_DIGEST_MISMATCH",
      result: null,
    });
    await view.waitFor(() => view.text().includes("không khớp mã kiểm tra"));
    await settle(view);
    assert.equal(findButton(view, "Dùng bản có trên máy"), null);
    const downloadBtn = findButtonContaining(view, "Tải AI về");
    assert.ok(downloadBtn);
    assert.equal(downloadBtn.props["data-variant"], "default");
    assert.ok(!downloadBtn.props.disabled);
    downloadBtn.props.onClick();
    await view.waitFor(
      () => findButton(view, "Vào phần mềm, tiếp tục chạy nền") !== null,
    );
    assert.equal(tauri.commandCalls("models_download").length, 1);
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("one model taken from the machine still says the other is missing", async () => {
  const tauri = installTauri({ status: twoModels() });
  const view = mount(FirstRunModels, { onContinue: () => {} });
  try {
    await view.waitFor(() => view.text().includes("Đang quét các ổ đĩa…"));
    tauri.emit("models-scan-done", {
      ok: true,
      code: null,
      result: { found: [{ role: "ai1", path: "D:\\a.gguf" }], folders: 10 },
    });
    await view.waitFor(() => findButton(view, "Dùng bản có trên máy") !== null);
    findButton(view, "Dùng bản có trên máy").props.onClick();
    await settle(view);
    tauri.emit("models-done", {
      run: nextRun(),
      ok: true,
      code: null,
      result: twoModels("ready", "missing"),
    });
    await view.waitFor(() => view.text().includes("còn thiếu 1"));
    assert.ok(!view.text().includes("AI sẵn sàng"));
    assert.ok(findButton(view, "Dùng ngay, thêm AI sau"));
    assert.equal(findButton(view, "Dùng bản có trên máy"), null);
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("a damaged model stays damaged when the panel is reopened during an import of the other", async () => {
  const tauri = installTauri({ status: twoModels("missing", "ready") });
  let view = mount(ModelsPanel, {});
  try {
    await view.waitFor(() => view.find((n) => n.type === "ul") !== null);
    await openDetails(view);
    await view.waitFor(() => findButton(view, "Kiểm tra tệp") !== null);
    await settle(view);
    tauri.setStatus(twoModels("missing", "damaged"));
    findButton(view, "Kiểm tra tệp").props.onClick();
    await view.waitFor(() => view.text().includes("Tệp hỏng"));
    // The quick status compares sizes only.
    tauri.setStatus(twoModels("missing", "ready"));
    findButton(view, "Quét máy tìm mô hình").props.onClick();
    await settle(view);
    tauri.emit("models-scan-done", {
      ok: true,
      code: null,
      result: { found: [{ role: "ai1", path: "D:\\a.gguf" }], folders: 10 },
    });
    await view.waitFor(() => findButton(view, "Dùng bản có trên máy") !== null);
    // The scan looks for missing files only: the damaged one still needs a replacement.
    assert.ok(view.text().includes("Tìm thấy 1 trong 2 mô hình còn cần"));
    findButton(view, "Dùng bản có trên máy").props.onClick();
    await settle(view);
    view.unmount();
    tauri.setStatus(twoModels("missing", "ready", true));
    view = mount(ModelsPanel, {});
    await view.waitFor(() => findButton(view, "Dừng") !== null);
    tauri.emit("models-done", {
      run: nextRun(),
      ok: true,
      code: null,
      result: twoModels("ready", "ready"),
    });
    await view.waitFor(() => view.text().includes("còn thiếu 1"));
    assert.ok(view.text().includes("Tệp hỏng"));
    assert.ok(!view.text().includes("AI sẵn sàng"));
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("reopening ModelsPanel after a background failure shows the error without overwriting new user actions", async () => {
  const tauri = installTauri({ status: twoModels() });
  let view = mount(ModelsPanel, {});
  try {
    await view.waitFor(() => findButtonContaining(view, "Tải AI về") !== null);
    findButtonContaining(view, "Tải AI về").props.onClick();
    await view.waitFor(() => findButton(view, "Dừng") !== null);
    view.unmount();

    // The download failed while the panel was closed.
    tauri.setStatus({
      ...twoModels("missing", "missing", false),
      progress: null,
      last: {
        run: nextRun(),
        ok: false,
        code: "MODEL_DOWNLOAD_FAILED",
        result: null,
      },
    });
    view = mount(ModelsPanel, {});
    await view.waitFor(() => view.text().includes("Mất kết nối khi tải"));
    assert.equal(findButton(view, "Dừng"), null);
    assert.match(
      view.find((n) => n.props.role === "status").text(),
      /Mất kết nối khi tải/u,
    );
    view.unmount();

    // The next visit does not tell it again.
    view = mount(ModelsPanel, {});
    await view.waitFor(() => findButtonContaining(view, "Tải AI về") !== null);
    await settle(view);
    assert.doesNotMatch(view.text(), /Mất kết nối khi tải/u);
    view.unmount();

    // A found-file import that failed while closed keeps the found-file error wording.
    markFoundImport(true);
    tauri.setStatus({
      ...twoModels("missing", "missing", false),
      progress: null,
      last: {
        run: nextRun(),
        ok: false,
        code: "MODEL_DIGEST_MISMATCH",
        result: null,
      },
    });
    view = mount(ModelsPanel, {});
    await view.waitFor(() =>
      view.text().includes("Tệp tìm thấy không khớp mã kiểm tra"),
    );
  } finally {
    view.unmount();
    tauri.cleanup();
  }

  // If the user submits an invalid folder before initial status resolves, stale last must not overwrite it.
  let resolveStatus;
  const pendingStatus = new Promise((resolve) => {
    resolveStatus = resolve;
  });
  const tauriRace = installTauri({
    onInvoke: async (command) => {
      if (command === "models_status") return pendingStatus;
      if (command === "models_import") throw "MODEL_SOURCE_INVALID";
      return null;
    },
  });
  const raceView = mount(ModelsPanel, {});
  try {
    await settle(raceView);
    await openDetails(raceView);
    const input = raceView.find((n) => n.type === "input");
    assert.ok(input);
    input.props.onChange({ target: { value: "- E:\\CV-Manager-models" } });
    await raceView.flush();
    findButton(raceView, "Nhập").props.onClick();
    await raceView.waitFor(() => raceView.text().includes("đủ đường dẫn"));
    resolveStatus({
      ...twoModels("missing", "missing", false),
      progress: null,
      last: {
        run: nextRun(),
        ok: false,
        code: "MODEL_DOWNLOAD_FAILED",
        result: null,
      },
    });
    await raceView.waitFor(
      () => raceView.find((n) => n.type === "ul") !== null,
    );
    await settle(raceView);
    assert.match(raceView.text(), /đủ đường dẫn/u);
    assert.doesNotMatch(raceView.text(), /Mất kết nối khi tải/u);
  } finally {
    raceView.unmount();
    tauriRace.cleanup();
  }
});

test("reopening ModelsPanel after background repair clears known damage and stops overcounting remainingBytes", async () => {
  const ai2Base = {
    role: "ai2",
    file: "d1-3B-Q8_0.gguf",
    bytes: 2_874_781_280,
    repo: "LiquidAI/d1-3B-GGUF",
    revision: "bb1e436e",
    license: "lfm1.0",
  };
  const statusOf = (ai1, ai2, extra = {}) => ({
    folder: "C:\\data\\models",
    device: null,
    busy: false,
    progress: null,
    last: null,
    ...extra,
    models: [
      modelItem({ role: "ai1", ...ai1 }),
      modelItem({ ...ai2Base, ...ai2 }),
    ],
  });

  const tauri = installTauri({
    status: statusOf(
      { state: "ready", modified_ns: "1700000000000000100" },
      { state: "missing", modified_ns: null },
    ),
  });
  let view = mount(ModelsPanel, {});
  try {
    await view.waitFor(() => view.find((n) => n.type === "ul") !== null);
    await openDetails(view);
    await view.waitFor(() => findButton(view, "Kiểm tra tệp") !== null);
    tauri.setStatus(
      statusOf(
        { state: "damaged", modified_ns: "1700000000000000100" },
        { state: "missing", modified_ns: null },
      ),
    );
    findButton(view, "Kiểm tra tệp").props.onClick();
    await view.waitFor(() => view.text().includes("Tệp hỏng"));
    assert.equal(
      findButtonContaining(view, "Tải AI về")?.text(),
      "Tải AI về (5,62 GB)",
    );

    findButtonContaining(view, "Tải AI về").props.onClick();
    await view.waitFor(() => findButton(view, "Dừng") !== null);
    view.unmount();

    const repaired = statusOf(
      { state: "ready", modified_ns: "1700000005000000200" },
      { state: "ready", modified_ns: "1700000005000000300" },
    );
    tauri.setStatus({
      ...repaired,
      last: { run: nextRun(), ok: true, code: null, result: repaired },
    });
    view = mount(ModelsPanel, {});
    await view.waitFor(() => view.text().includes("AI sẵn sàng"));
    assert.ok(!view.text().includes("Tệp hỏng"));
    assert.equal(findButtonContaining(view, "Tải AI về")?.text(), "Tải AI về");
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("reopening while a background job is still running shows its last progress immediately", async () => {
  const runningStatus = {
    ...twoModels("missing", "missing", true),
    progress: {
      file: "Qwen3.5-4B-Q4_K_M.gguf",
      done: 1_370_468_944,
      total: 2_740_937_888,
    },
    last: null,
  };
  const tauri = installTauri({ status: runningStatus });
  const view = mount(FirstRunModels, { onContinue: () => {} });
  try {
    await view.waitFor(() => findButton(view, "Dừng") !== null);
    await settle(view);
    assert.match(view.text(), /Đang nhận tệp Qwen3\.5-4B-Q4_K_M\.gguf…/u);
    assert.match(view.text(), /50%/u);
    const bar = view.find((n) => n.props.role === "progressbar");
    assert.ok(bar);
    assert.equal(bar.props["aria-valuenow"], 50);
    assert.ok(findButton(view, "Vào phần mềm, tiếp tục chạy nền"));
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("a damaged model replaced before a later model fails becomes Đã cài and leaves remainingBytes accurate", async () => {
  const ai2Base = {
    role: "ai2",
    file: "d1-3B-Q8_0.gguf",
    bytes: 2_874_781_280,
    repo: "LiquidAI/d1-3B-GGUF",
    revision: "bb1e436e",
    license: "lfm1.0",
  };
  const statusOf = (ai1, ai2, extra = {}) => ({
    folder: "C:\\data\\models",
    device: null,
    busy: false,
    progress: null,
    last: null,
    ...extra,
    models: [
      modelItem({ role: "ai1", ...ai1 }),
      modelItem({ ...ai2Base, ...ai2 }),
    ],
  });

  const tauri = installTauri({
    status: statusOf(
      { state: "ready", modified_ns: "1700000000000000100" },
      { state: "missing", modified_ns: null },
    ),
  });
  const view = mount(ModelsPanel, {});
  try {
    await view.waitFor(() => view.find((n) => n.type === "ul") !== null);
    await openDetails(view);
    await view.waitFor(() => findButton(view, "Kiểm tra tệp") !== null);
    tauri.setStatus(
      statusOf(
        { state: "damaged", modified_ns: "1700000000000000100" },
        { state: "missing", modified_ns: null },
      ),
    );
    findButton(view, "Kiểm tra tệp").props.onClick();
    await view.waitFor(() => view.text().includes("Tệp hỏng"));
    assert.equal(
      findButtonContaining(view, "Tải AI về")?.text(),
      "Tải AI về (5,62 GB)",
    );

    findButtonContaining(view, "Tải AI về").props.onClick();
    await view.waitFor(() => findButton(view, "Dừng") !== null);
    tauri.setStatus(
      statusOf(
        { state: "ready", modified_ns: "1700000005000000200" },
        { state: "missing", modified_ns: null },
        {
          last: {
            run: nextRun(),
            ok: false,
            code: "MODEL_DOWNLOAD_FAILED",
            result: null,
          },
        },
      ),
    );
    tauri.emit("models-done", {
      run: nextRun(),
      ok: false,
      code: "MODEL_DOWNLOAD_FAILED",
      result: null,
    });
    await view.waitFor(() => view.text().includes("Mất kết nối khi tải"));
    await settle(view);

    assert.match(view.text(), /Đã cài/u);
    assert.ok(!view.text().includes("Tệp hỏng"));
    assert.equal(
      findButtonContaining(view, "Tải AI về")?.text(),
      "Tải AI về (2,87 GB)",
    );
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

async function fillSetupForm(view) {
  const values = [
    "Cơ quan thử",
    "quantri",
    "mật-khẩu-đủ-dài-15-ký-tự",
    "mật-khẩu-đủ-dài-15-ký-tự",
  ];
  for (let i = 0; i < values.length; i++) {
    const inputs = view.findAll((n) => n.type === "input");
    assert.equal(inputs.length, 4);
    inputs[i].props.onChange({ target: { value: values[i] } });
    await view.flush();
  }
  const checkbox = view.find((n) => n.props.role === "checkbox");
  assert.ok(checkbox);
  checkbox.props.onClick();
  await view.flush();
}

test("FirstRunSetup calls onCreated only when access.setup() resolves true", async () => {
  // Returns false -> onCreated must not run.
  let falseCalls = 0;
  let createdOnFalse = 0;
  const falseView = mount(FirstRunSetup, {
    access: {
      setup: async () => {
        falseCalls += 1;
        return false;
      },
    },
    snapshot: { state: "setup", message: "", pending: false },
    onCreated: () => {
      createdOnFalse += 1;
    },
  });
  try {
    await fillSetupForm(falseView);
    const submitBtn = falseView.find(
      (n) => n.type === "button" && n.props.type === "submit",
    );
    assert.ok(submitBtn && !submitBtn.props.disabled);
    const falseForm = falseView.find((n) => n.type === "form");
    falseForm.props.onSubmit({ preventDefault() {} });
    await settle(falseView);
    assert.equal(falseCalls, 1);
    assert.equal(createdOnFalse, 0);
  } finally {
    falseView.unmount();
  }

  // Returns true (even after FirstRunSetup unmounts) -> onCreated runs once.
  let resolveSetup;
  const pendingSetup = new Promise((resolve) => {
    resolveSetup = resolve;
  });
  let received = null;
  let createdOnTrue = 0;
  const trueView = mount(FirstRunSetup, {
    access: {
      setup: async (agency, login, password) => {
        received = [agency, login, password];
        return pendingSetup;
      },
    },
    snapshot: { state: "setup", message: "", pending: false },
    onCreated: () => {
      createdOnTrue += 1;
    },
  });
  try {
    await fillSetupForm(trueView);
    const trueForm = trueView.find((n) => n.type === "form");
    trueForm.props.onSubmit({ preventDefault() {} });
    assert.deepEqual(received, [
      "Cơ quan thử",
      "quantri",
      "mật-khẩu-đủ-dài-15-ký-tự",
    ]);
    assert.equal(createdOnTrue, 0);
    // Unmount before setup resolves, as happens when DesktopAccess flips to active.
    trueView.unmount();
    resolveSetup(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(createdOnTrue, 1);
  } finally {
    trueView.unmount();
  }
});

test("FirstRunSetup enforces server passwordLimits and both FirstRunSetup and FirstRunModels expose data-cv-screen on root", async () => {
  const setupView = mount(FirstRunSetup, {
    access: {
      passwordLimits: {
        password_min_characters: 18,
        password_max_characters: 64,
      },
      setup: async () => true,
    },
    snapshot: { state: "setup", message: "", pending: false },
  });
  try {
    assert.ok(
      setupView.tree()[0]?.props &&
        "data-cv-screen" in setupView.tree()[0].props,
      "FirstRunSetup root must carry data-cv-screen",
    );
    assert.match(setupView.text(), /Từ 18 đến 64 ký tự/u);

    const inputs = setupView.findAll((n) => n.type === "input");
    inputs[0].props.onChange({ target: { value: "Cơ quan thử" } });
    inputs[1].props.onChange({ target: { value: "quantri" } });
    // 15 chars satisfies default 15 but fails server minimum 18.
    inputs[2].props.onChange({ target: { value: "123456789012345" } });
    inputs[3].props.onChange({ target: { value: "123456789012345" } });
    await setupView.flush();
    setupView.find((n) => n.props.role === "checkbox").props.onClick();
    await setupView.flush();

    const submitBefore = setupView.find(
      (n) => n.type === "button" && n.props.type === "submit",
    );
    assert.equal(submitBefore.props.disabled, true);
    assert.match(setupView.text(), /mật khẩu từ 18 ký tự/u);

    const inputs2 = setupView.findAll((n) => n.type === "input");
    inputs2[2].props.onChange({ target: { value: "123456789012345678" } });
    inputs2[3].props.onChange({ target: { value: "123456789012345678" } });
    await setupView.flush();

    const submitAfter = setupView.find(
      (n) => n.type === "button" && n.props.type === "submit",
    );
    assert.equal(submitAfter.props.disabled, false);
  } finally {
    setupView.unmount();
  }

  const tauri = installTauri({ status: twoModels() });
  const modelsView = mount(FirstRunModels, { onContinue: () => {} });
  try {
    await modelsView.waitFor(
      () => modelsView.find((n) => n.type === "ul") !== null,
    );
    assert.ok(
      modelsView.tree()[0]?.props &&
        "data-cv-screen" in modelsView.tree()[0].props,
      "FirstRunModels root must carry data-cv-screen",
    );
  } finally {
    modelsView.unmount();
    tauri.cleanup();
  }
});

test("N2: FirstRunSetup defaults login to quantri, toggles both passwords, and uses plain Vietnamese labels", async () => {
  const view = mount(FirstRunSetup, {
    access: { setup: async () => true },
    snapshot: { state: "setup", message: "", pending: false },
  });
  try {
    assert.equal(
      view.find((n) => n.type === "h1")?.text(),
      "Tạo tài khoản quản trị đầu tiên",
    );
    assert.ok(view.text().includes("Tên công ty dịch vụ của bạn"));
    assert.ok(
      view
        .text()
        .includes("Dùng để đăng nhập những lần sau. Viết liền, không dấu."),
    );
    assert.equal(
      view.text().includes("Từ 1 đến 64 ký tự, bắt đầu bằng chữ thường"),
      false,
    );
    assert.ok(
      view
        .text()
        .includes(
          "Hãy ghi lại mật khẩu này. Nếu quên, chưa có cách nào lấy lại.",
        ),
    );
    assert.ok(
      view
        .text()
        .includes(
          "Tôi hiểu đây là bản thử: chỉ nhập dữ liệu giả, không nhập hồ sơ của ứng viên thật.",
        ),
    );
    assert.ok(view.text().includes("tên công ty dịch vụ của bạn"));
    assert.ok(view.text().includes("đánh dấu ô xác nhận chỉ nhập dữ liệu giả"));

    const inputs = view.findAll((n) => n.type === "input");
    assert.equal(inputs[1].props.value, "quantri");
    assert.equal(inputs[2].props.type, "password");
    assert.equal(inputs[3].props.type, "password");

    // Toggle first password field visibility independently of the repeat field.
    const showPw = view.find(
      (n) => n.type === "button" && n.props["aria-label"] === "Hiện mật khẩu",
    );
    assert.ok(showPw);
    showPw.props.onClick();
    await view.flush();
    assert.equal(view.findAll((n) => n.type === "input")[2].props.type, "text");
    assert.equal(
      view.findAll((n) => n.type === "input")[3].props.type,
      "password",
    );
    assert.ok(
      view.find(
        (n) => n.type === "button" && n.props["aria-label"] === "Ẩn mật khẩu",
      ),
    );

    // Toggle repeat password field visibility.
    const showRepeat = view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Hiện mật khẩu nhập lại",
    );
    assert.ok(showRepeat);
    showRepeat.props.onClick();
    await view.flush();
    assert.equal(view.findAll((n) => n.type === "input")[3].props.type, "text");
    assert.ok(
      view.find(
        (n) =>
          n.type === "button" &&
          n.props["aria-label"] === "Ẩn mật khẩu nhập lại",
      ),
    );

    // Invalid login reveals the full rule after blur; fixing it hides the full rule again.
    const loginField = view.findAll((n) => n.type === "input")[1];
    loginField.props.onChange({ target: { value: "_sai" } });
    loginField.props.onBlur();
    await view.flush();
    assert.ok(
      view
        .text()
        .includes(
          "Từ 1 đến 64 ký tự, bắt đầu bằng chữ thường không dấu hoặc số",
        ),
    );
    view
      .findAll((n) => n.type === "input")[1]
      .props.onChange({ target: { value: "lan.admin" } });
    await view.flush();
    assert.equal(
      view.findAll((n) => n.type === "input")[1].props.value,
      "lan.admin",
    );
    assert.equal(
      view.text().includes("Từ 1 đến 64 ký tự, bắt đầu bằng chữ thường"),
      false,
    );
  } finally {
    view.unmount();
  }
});

test("N3 & N5: ModelsPanel keeps details folded, opens on MODEL_NOT_AVAILABLE, and uses folder picker", async () => {
  let pickedPath = "E:\\USB\\CV-Manager-models";
  let failPick = false;
  const tauri = installTauri({
    onInvoke: async (command) => {
      if (command === "models_status") return twoModels();
      if (command === "pick_folder") {
        if (failPick) throw "FOLDER_UNAVAILABLE";
        return pickedPath;
      }
      return null;
    },
  });
  const view = mount(ModelsPanel, {});
  try {
    await view.waitFor(() => view.find((n) => n.type === "ul") !== null);
    const closedText = view.text();
    assert.ok(
      closedText.includes(
        "AI đọc CV và đề xuất mức điểm. Cần tải một lần, khoảng 5,6 GB; sau đó chạy ngay trên máy, không cần mạng.",
      ),
    );
    assert.ok(closedText.includes("AI đọc CV"));
    assert.ok(closedText.includes("AI đề xuất điểm"));
    assert.equal(closedText.includes("Qwen3.5 4B"), false);
    assert.equal(closedText.includes("LiquidAI d1 3B"), false);
    assert.equal(closedText.includes("LM Studio"), false);
    assert.equal(closedText.includes("Apache-2.0"), false);
    assert.equal(
      findButton(view, "Cách khác và chi tiết")?.props["aria-expanded"],
      false,
    );

    // MODEL_NOT_AVAILABLE automatically opens the "Cách khác và chi tiết" fold.
    tauri.emit("models-done", {
      run: nextRun(),
      ok: false,
      code: "MODEL_NOT_AVAILABLE",
      result: null,
    });
    await view.waitFor(
      () =>
        findButton(view, "Cách khác và chi tiết")?.props["aria-expanded"] ===
        true,
    );
    const openText = view.text();
    assert.ok(openText.includes("Qwen3.5 4B"));
    assert.ok(openText.includes("LiquidAI d1 3B"));
    assert.ok(openText.includes("LM Studio"));
    assert.ok(openText.includes("Apache-2.0"));
    assert.ok(openText.includes("unsloth/Qwen3.5-4B-GGUF"));

    // "Chọn thư mục…" fills the import folder input and keeps it on cancel/error.
    const pickBtn = findButton(view, "Chọn thư mục…");
    assert.ok(pickBtn);
    pickBtn.props.onClick();
    await view.waitFor(
      () => view.find((n) => n.type === "input")?.props.value === pickedPath,
    );
    const chooserReady = () =>
      !findButton(view, "Chọn thư mục…").props["aria-disabled"];
    await view.waitFor(chooserReady);
    pickedPath = null;
    findButton(view, "Chọn thư mục…").props.onClick();
    await view.flush();
    await view.waitFor(chooserReady);
    assert.equal(
      view.find((n) => n.type === "input")?.props.value,
      "E:\\USB\\CV-Manager-models",
    );

    failPick = true;
    findButton(view, "Chọn thư mục…").props.onClick();
    await view.waitFor(() =>
      view
        .text()
        .includes(
          "Chưa mở được cửa sổ chọn thư mục. Bạn có thể gõ đường dẫn trực tiếp.",
        ),
    );
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("ModelsPanel folder chooser uses aria-disabled while picking, keeps focus on cancel, and focuses input on pick", async () => {
  let pickCalls = 0;
  let resolvePick;
  const tauri = installTauri({
    onInvoke: async (command) => {
      if (command === "models_status") return twoModels();
      if (command === "pick_folder") {
        pickCalls += 1;
        return new Promise((resolve) => {
          resolvePick = resolve;
        });
      }
      return null;
    },
  });
  const view = mount(ModelsPanel, {});
  try {
    await view.waitFor(() => view.find((n) => n.type === "ul") !== null);
    findButton(view, "Cách khác và chi tiết").props.onClick();
    await view.flush();

    const pickBtn = findButton(view, "Chọn thư mục…");
    pickBtn.focus();
    pickBtn.props.onClick();
    await view.flush();
    assert.equal(pickCalls, 1);
    assert.equal(
      Boolean(findButton(view, "Chọn thư mục…").props.disabled),
      false,
    );
    assert.equal(
      findButton(view, "Chọn thư mục…").props["aria-disabled"],
      true,
    );
    assert.equal(globalThis.document.activeElement, pickBtn);
    // A second click while picking returns early without opening another chooser.
    findButton(view, "Chọn thư mục…").props.onClick();
    await view.flush();
    assert.equal(pickCalls, 1);

    // Cancelling leaves focus on the chooser button.
    resolvePick(null);
    await view.waitFor(
      () => !findButton(view, "Chọn thư mục…").props["aria-disabled"],
    );
    assert.equal(globalThis.document.activeElement, pickBtn);

    // Picking a folder fills the input and moves focus to it.
    pickBtn.props.onClick();
    await view.flush();
    assert.equal(pickCalls, 2);
    resolvePick("E:\\USB\\CV-Manager-models");
    await view.waitFor(
      () =>
        view.find((n) => n.type === "input")?.props.value ===
        "E:\\USB\\CV-Manager-models",
    );
    assert.equal(
      globalThis.document.activeElement,
      view.find((n) => n.type === "input"),
    );
  } finally {
    view.unmount();
    tauri.cleanup();
  }
});

test("H5: ModelsPanel and FirstRunModels show what the AI runs on", async () => {
  const defaultText =
    "Phần mềm tự dùng card đồ họa để chạy AI nhanh hơn nếu máy có card phù hợp. Nếu không, AI chạy bằng bộ xử lý của máy.";
  const cpuText =
    "Lần chấm CV gần nhất, AI chạy bằng bộ xử lý của máy. Kết quả vẫn dùng bình thường, chỉ chậm hơn.";

  const firstRunTauri = installTauri({
    status: { ...twoModels(), device: null },
  });
  const firstRun = mount(FirstRunModels, { onContinue: () => {} });
  try {
    await firstRun.waitFor(
      () => firstRun.find((n) => n.type === "ul") !== null,
    );
    assert.ok(firstRun.text().includes(defaultText));
  } finally {
    firstRun.unmount();
    firstRunTauri.cleanup();
  }

  for (const [device, expected] of [
    [null, defaultText],
    [{ backend: "cpu", name: null }, cpuText],
    [
      { backend: "vulkan", name: "NVIDIA GeForce RTX 4060 Laptop GPU" },
      "Lần chấm CV gần nhất, AI chạy bằng card đồ họa NVIDIA GeForce RTX 4060 Laptop GPU.",
    ],
  ]) {
    const tauri = installTauri({
      status: { ...twoModels("ready", "ready"), device },
    });
    const panel = mount(ModelsPanel, {});
    try {
      await panel.waitFor(() => panel.find((n) => n.type === "ul") !== null);
      assert.ok(panel.text().includes(expected), expected);
    } finally {
      panel.unmount();
      tauri.cleanup();
    }
  }
});
