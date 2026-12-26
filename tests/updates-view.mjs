// The in-app update: the notice above every screen and the settings panel, with a fake shell
// (window.__TAURI__) that keeps the state src-tauri/src/updates.rs would.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

const PANEL = "apps/desktop/src/settings/update-panel.tsx";
const { updateMessage, updatePercent, updateText, updateTitle } = loadTsxModule(
  "apps/desktop/src/settings/updates.ts",
);

const NONE = {
  phase: "none",
  version: null,
  done: null,
  total: null,
  code: null,
};
const OFFERED = { ...NONE, phase: "offered", version: "0.1.2" };

/** The notice remembers what it did for as long as the application is open, so the tests share
 * one opening and run in order. */
const { UpdateNotice, UpdatePanel } = loadTsxModule(PANEL);

function installShell({ update = NONE, automatic = true, answers = {} } = {}) {
  const calls = [];
  const handlers = new Set();
  let state = update;
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command, args) => {
        calls.push(args ? [command, args] : [command]);
        if (command in answers) return answers[command](handlers);
        if (command === "update_status")
          return { current: "0.1.1", automatic, update: state };
        return null;
      },
    },
    event: {
      listen: async (name, handler) => {
        assert.equal(name, "update-state");
        handlers.add(handler);
        return () => handlers.delete(handler);
      },
    },
  };
  return {
    handlers,
    asked: () => calls.filter(([name]) => name !== "update_status"),
    tell(next) {
      state = next;
      for (const handler of [...handlers]) handler({ payload: next });
    },
  };
}

const CLICK = {
  isPropagationStopped: () => false,
  isDefaultPrevented: () => false,
  preventDefault() {},
  stopPropagation() {},
};

const button = (view, label) =>
  view.find((node) => node.type === "button" && node.text() === label);

async function withShell(Component, options, act) {
  const shell = installShell(options);
  const view = mount(Component, {});
  try {
    for (let i = 0; i < 6; i++) await view.flush();
    await act(shell, view);
  } finally {
    view.unmount();
    delete globalThis.__TAURI__;
  }
  // Listening stops once the shell has confirmed it started.
  await new Promise((done) => setImmediate(done));
  assert.equal(shell.handlers.size, 0);
}

test("each phase says what happens and what the person keeps", () => {
  assert.equal(updateTitle(OFFERED), "Có phiên bản mới 0.1.2");
  assert.match(updateText(OFFERED, "0.1.1"), /đang dùng phiên bản 0\.1\.1/u);
  const downloading = {
    ...OFFERED,
    phase: "downloading",
    done: 50_000_000,
    total: 200_000_000,
  };
  assert.equal(updatePercent(downloading), 25);
  assert.match(updateText(downloading, "0.1.1"), /50 MB trên 200 MB/u);
  assert.equal(updatePercent({ ...downloading, total: null }), null);
  assert.match(
    updateText({ ...OFFERED, phase: "ready" }, "0.1.1"),
    /Lưu nội dung đang soạn/u,
  );
});

test("every refusal of the shell has its own words", () => {
  const rust = readFileSync("apps/desktop/src-tauri/src/updates.rs", "utf8")
    .split("#[cfg(test)]")[0]
    .match(/"(?:UPDATE|BACKUP|MODELS)_[A-Z_]+"/gu)
    .map((code) => code.slice(1, -1));
  assert.ok(rust.includes("UPDATE_SIGNATURE_INVALID"));
  for (const code of rust)
    assert.doesNotMatch(updateMessage(code), /\(mã/u, code);
  assert.match(updateMessage("SOMETHING"), /mã SOMETHING/u);
});

test("the notice does not check when Settings turned that off", async () => {
  await withShell(UpdateNotice, { automatic: false }, (shell, view) => {
    assert.deepEqual(shell.asked(), []);
    assert.equal(view.text(), "");
  });
});

test("one silent check per opening, then the offer, the download and the install", async () => {
  await withShell(
    UpdateNotice,
    {
      answers: { update_check: () => Promise.reject("UPDATE_CHECK_FAILED") },
    },
    async (shell, view) => {
      assert.deepEqual(shell.asked(), [["update_check"]]);
      assert.equal(view.text(), "");
      shell.tell(OFFERED);
      await view.waitFor(() => button(view, "Cập nhật ngay"));
      button(view, "Cập nhật ngay").props.onClick();
      shell.tell({ ...OFFERED, phase: "downloading", done: 1, total: 4 });
      await view.waitFor(() => button(view, "Dừng tải"));
      assert.equal(button(view, "Để sau"), null);
      shell.tell({ ...OFFERED, phase: "ready" });
      await view.waitFor(() => button(view, "Cài và mở lại"));
      button(view, "Cài và mở lại").props.onClick();
      await view.flush();
      assert.deepEqual(shell.asked(), [
        ["update_check"],
        ["update_download"],
        ["update_install"],
      ]);
    },
  );
  await withShell(UpdateNotice, {}, (shell) => {
    assert.deepEqual(shell.asked(), []);
  });
});

test("a refusal and a failed download are told", async () => {
  await withShell(
    UpdateNotice,
    {
      update: { ...OFFERED, phase: "ready" },
      answers: { update_install: () => Promise.reject("BACKUP_BUSY") },
    },
    async (shell, view) => {
      button(view, "Cài và mở lại").props.onClick();
      await view.waitFor(() => view.text().includes("Đang sao lưu dữ liệu"));
      shell.tell({ ...OFFERED, code: "UPDATE_SIGNATURE_INVALID" });
      await view.waitFor(() => button(view, "Cập nhật ngay"));
      assert.match(view.text(), /không đúng chữ ký/u);
      assert.doesNotMatch(view.text(), /Đang sao lưu dữ liệu/u);
    },
  );
  await withShell(
    UpdateNotice,
    { update: { ...OFFERED, code: "UPDATE_SIGNATURE_INVALID" } },
    (_, view) => {
      assert.match(view.text(), /không đúng chữ ký/u);
    },
  );
});

test("an update that moves on while the shell answers is not lost", async () => {
  const say = (handlers, state) => {
    for (const handler of handlers) handler({ payload: state });
  };
  const ready = { ...OFFERED, phase: "ready" };
  await withShell(
    UpdatePanel,
    {
      answers: {
        update_status: async (handlers) => {
          const answer = { current: "0.1.1", automatic: true, update: OFFERED };
          say(handlers, {
            ...OFFERED,
            phase: "downloading",
            done: 1,
            total: 4,
          });
          return answer;
        },
        update_automatic: async (handlers) => say(handlers, ready),
      },
    },
    async (_, view) => {
      await view.waitFor(() => button(view, "Dừng tải"));
      const choice = view.find((node) => node.props.role === "checkbox");
      choice.props.onClick(CLICK);
      await view.waitFor(
        () =>
          view.find((node) => node.props.role === "checkbox").props[
            "aria-checked"
          ] === false,
      );
      assert.ok(button(view, "Cài và mở lại"));
    },
  );
});

test("“Để sau” hides the offer until the application opens again or the update moves on", async () => {
  await withShell(UpdateNotice, { update: OFFERED }, async (_, view) => {
    button(view, "Để sau").props.onClick();
    await view.waitFor(() => view.text() === "");
  });
  await withShell(UpdateNotice, { update: OFFERED }, async (shell, view) => {
    assert.equal(view.text(), "");
    shell.tell({ ...OFFERED, phase: "ready" });
    await view.waitFor(() => button(view, "Cài và mở lại"));
  });
});

test("Settings checks on request, says so, and keeps the choice of checking by itself", async () => {
  await withShell(UpdatePanel, {}, async (shell, view) => {
    assert.match(view.text(), /Phiên bản đang dùng: 0\.1\.1/u);
    button(view, "Kiểm tra phiên bản mới").props.onClick();
    await view.waitFor(() => view.text().includes("phiên bản mới nhất"));
    const choice = view.find((node) => node.props.role === "checkbox");
    assert.equal(choice.props["aria-checked"], true);
    const helpId = choice.props["aria-describedby"];
    assert.ok(helpId);
    const helpNote = view.find((node) => node.props.id === helpId);
    assert.equal(
      helpNote?.text(),
      "Chỉ hỏi trang phát hành trên GitHub, không gửi dữ liệu của bạn.",
    );
    choice.props.onClick(CLICK);
    await view.waitFor(
      () =>
        view.find((node) => node.props.role === "checkbox").props[
          "aria-checked"
        ] === false,
    );
    assert.deepEqual(shell.asked(), [
      ["update_check"],
      ["update_automatic", { automatic: false }],
    ]);
  });
  await withShell(
    UpdatePanel,
    {
      answers: { update_check: () => Promise.reject("UPDATE_CHECK_FAILED") },
    },
    async (_, view) => {
      button(view, "Kiểm tra phiên bản mới").props.onClick();
      await view.waitFor(() => view.text().includes("kết nối Internet"));
      assert.doesNotMatch(view.text(), /phiên bản mới nhất/u);
    },
  );
});

test("2/may-3: double-clicking Cập nhật ngay locks buttons and phase transitions clear stale UPDATE_BUSY alert", async () => {
  let resolveDownload;
  let calls = 0;
  await withShell(
    UpdatePanel,
    {
      update: OFFERED,
      answers: {
        update_download: () => {
          calls += 1;
          if (calls === 1) {
            return new Promise((resolve) => {
              resolveDownload = resolve;
            });
          }
          return Promise.reject("UPDATE_BUSY");
        },
      },
    },
    async (shell, view) => {
      const btn = button(view, "Cập nhật ngay");
      assert.ok(btn);
      btn.props.onClick();
      await view.flush();
      assert.equal(button(view, "Cập nhật ngay")?.props.disabled, true);

      // A second click while the first command is in flight is ignored instead of sending UPDATE_BUSY.
      button(view, "Cập nhật ngay")?.props.onClick();
      await view.flush();
      assert.deepEqual(shell.asked(), [["update_download"]]);

      resolveDownload(null);
      await view.flush();
      shell.tell({ ...OFFERED, phase: "downloading", done: 1, total: 4 });
      await view.waitFor(() => button(view, "Dừng tải"));
      shell.tell({ ...OFFERED, phase: "ready" });
      await view.waitFor(() => button(view, "Cài và mở lại"));
      assert.equal(
        view.find((node) => node.props.role === "alert"),
        null,
      );
      assert.doesNotMatch(view.text(), /Đang có một lần cập nhật khác/u);
    },
  );
});

test("2/may-3: same-phase shell error code clears stale refusal alert on UpdatePanel without blocking automatic checkbox during check", async () => {
  await withShell(
    UpdatePanel,
    {
      update: { ...OFFERED, phase: "ready" },
      answers: {
        update_install: () => Promise.reject("UPDATE_UNAVAILABLE"),
      },
    },
    async (shell, view) => {
      button(view, "Cài và mở lại").props.onClick();
      await view.waitFor(() =>
        view.text().includes("Bản cài này không tự cập nhật được."),
      );
      // Same phase ("ready") with a fresh shell code must replace the stale refusal alert.
      shell.tell({
        ...OFFERED,
        phase: "ready",
        code: "UPDATE_INSTALL_FAILED",
      });
      await view.waitFor(() => view.text().includes("Chưa chạy được bộ cài"));
      assert.doesNotMatch(view.text(), /Bản cài này không tự cập nhật được/u);
    },
  );

  let resolveCheck;
  await withShell(
    UpdatePanel,
    {
      answers: {
        update_check: () =>
          new Promise((resolve) => {
            resolveCheck = resolve;
          }),
      },
    },
    async (shell, view) => {
      button(view, "Kiểm tra phiên bản mới").props.onClick();
      await view.flush();
      assert.equal(button(view, "Đang kiểm tra…")?.props.disabled, true);
      const choice = view.find((node) => node.props.role === "checkbox");
      choice.props.onClick(CLICK);
      await view.waitFor(
        () =>
          view.find((node) => node.props.role === "checkbox")?.props[
            "aria-checked"
          ] === false,
      );
      assert.deepEqual(shell.asked(), [
        ["update_check"],
        ["update_automatic", { automatic: false }],
      ]);
      resolveCheck(null);
      await view.flush();
    },
  );
});

test("toggling automatic checks while a check is pending does not silence UPDATE_CHECK_FAILED", async () => {
  let rejectCheck;
  await withShell(
    UpdatePanel,
    {
      answers: {
        update_check: () =>
          new Promise((_, reject) => {
            rejectCheck = reject;
          }),
      },
    },
    async (shell, view) => {
      button(view, "Kiểm tra phiên bản mới").props.onClick();
      await view.flush();
      assert.equal(button(view, "Đang kiểm tra…")?.props.disabled, true);

      const choice = view.find((node) => node.props.role === "checkbox");
      choice.props.onClick(CLICK);
      await view.waitFor(
        () =>
          view.find((node) => node.props.role === "checkbox")?.props[
            "aria-checked"
          ] === false,
      );

      rejectCheck("UPDATE_CHECK_FAILED");
      await view.waitFor(
        () =>
          view.text().includes("Chưa kiểm tra được phiên bản mới") &&
          button(view, "Kiểm tra phiên bản mới") !== null,
      );
      assert.doesNotMatch(view.text(), /phiên bản mới nhất/u);
      assert.deepEqual(shell.asked(), [
        ["update_check"],
        ["update_automatic", { automatic: false }],
      ]);
    },
  );
});
