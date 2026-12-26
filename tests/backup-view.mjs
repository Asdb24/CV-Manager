// Backup and restore as the settings screen words them, and the calls it makes to the desktop
// shell (a fake window.__TAURI__ stands in for it).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

const {
  backupAvailable,
  backupClient,
  backupMessage,
  byteSize,
  changesAfterText,
  compatibilityLabel,
  doneOutcome,
  inspectionOutcome,
  latestBackup,
  staleNote,
  formatCount,
  parentFolder,
  progressCount,
  progressLabel,
  progressPercent,
  reminderText,
  restorable,
  staleBackups,
  BACKUP_MESSAGES,
} = loadTsxModule("apps/desktop/src/settings/backup.ts");

// The shell numbers the jobs it runs: every end told here is that of a later one.
let runs = 0;
const nextRun = () => (runs += 1);

test("each stage of a backup reads as what it is doing", () => {
  assert.equal(
    progressLabel({ stage: "journal" }),
    "Đang đối chiếu nhật ký xóa…",
  );
  assert.equal(
    progressLabel({ stage: "database" }),
    "Đang sao lưu cơ sở dữ liệu…",
  );
  // The stage is live and said once; the count after every file is shown apart, not read out.
  assert.equal(
    progressLabel({ stage: "documents", done: 12, total: 340 }),
    "Đang chép tài liệu…",
  );
  assert.equal(
    progressLabel({ stage: "documents", done: 13, total: 340 }),
    progressLabel({ stage: "documents", done: 12, total: 340 }),
  );
  assert.equal(
    progressLabel({ stage: "verify", done: 3, total: 1343 }),
    "Đang đọc lại để kiểm tra…",
  );
  assert.equal(
    progressCount({ stage: "documents", done: 12, total: 340 }),
    "12/340 tệp",
  );
  assert.equal(
    progressCount({ stage: "verify", done: 3, total: 1343 }),
    "3/1.343 tệp",
  );
  assert.equal(progressCount({ stage: "database" }), null);
  assert.equal(progressLabel({ stage: "documents" }), "Đang chép tài liệu…");
  assert.equal(progressLabel({ stage: "later" }), "Đang sao lưu…");
  assert.equal(progressPercent({ stage: "database" }), null);
  assert.equal(progressPercent({ stage: "verify", done: 1, total: 3 }), 33);
  assert.equal(progressPercent({ stage: "documents", done: 0, total: 0 }), 100);
});

test("sizes use a Vietnamese decimal comma", () => {
  assert.equal(byteSize(2_740_937_888), "2,74 GB");
  assert.equal(byteSize(91_234_567), "91,2 MB");
  assert.equal(byteSize(2_100), "3 KB");
  assert.equal(byteSize(0), "1 KB");
  assert.equal(formatCount(1343), "1.343");
});

test("the next backup goes where the last one went", () => {
  assert.equal(
    parentFolder("E:\\Sao lưu CV Manager\\cv-backup-20261209-153012"),
    "E:\\Sao lưu CV Manager",
  );
  assert.equal(parentFolder("E:\\cv-backup-1"), "E:\\");
  assert.equal(parentFolder("E:/Sao lưu/cv-backup-1/"), "E:/Sao lưu");
  assert.equal(
    parentFolder("\\\\máy\\chia sẻ\\cv-backup-1"),
    "\\\\máy\\chia sẻ",
  );
  assert.equal(latestBackup([]), null);
  assert.equal(
    latestBackup([
      {
        folder: "E:\\B\\old",
        created: "2026-11-01T08:00:00Z",
        present: true,
        reachable: true,
        root: "E:\\",
      },
      {
        folder: "E:\\B\\newest",
        created: "2026-12-20T10:00:00Z",
        present: true,
        reachable: true,
        root: "E:\\",
      },
      {
        folder: "E:\\B\\mid",
        created: "2026-12-01T08:00:00Z",
        present: true,
        reachable: true,
        root: "E:\\",
      },
    ])?.folder,
    "E:\\B\\newest",
  );
});

test("only a backup of this installation, not newer, can be restored", () => {
  for (const [compatible, can] of [
    ["same", true],
    ["older", true],
    ["newer", false],
    ["other_installation", false],
    ["damaged", false],
    ["unsupported", false],
  ]) {
    assert.equal(restorable({ folder: "E:\\B", compatible }), can);
    assert.ok(compatibilityLabel(compatible).length > 0);
  }
  assert.match(compatibilityLabel("other_installation"), /đúng máy/u);
  assert.match(compatibilityLabel("unsupported"), /cơ sở dữ liệu/u);
});

test("what a restore does again is counted in words", () => {
  const none = {
    erasure: 0,
    withdrawal: 0,
    policy_revocation: 0,
    message_deletion: 0,
    announcement_deletion: 0,
  };
  assert.equal(changesAfterText(undefined), "");
  assert.equal(
    changesAfterText(none),
    "Chưa có lần xóa hay rút đồng ý nào sau thời điểm sao lưu.",
  );
  assert.equal(
    changesAfterText({ ...none, erasure: 4 }),
    "4 lần xóa ứng viên sau thời điểm này sẽ được làm lại khi khôi phục.",
  );
  assert.equal(
    changesAfterText({ ...none, erasure: 4, withdrawal: 1 }),
    "4 lần xóa ứng viên và 1 lần rút đồng ý sau thời điểm này sẽ được làm lại khi khôi phục.",
  );
  assert.equal(
    changesAfterText({
      ...none,
      erasure: 2,
      withdrawal: 1,
      policy_revocation: 3,
    }),
    "2 lần xóa ứng viên, 1 lần rút đồng ý và 3 lần thu hồi chính sách sau thời điểm này sẽ được làm lại khi khôi phục.",
  );
  assert.equal(
    changesAfterText({
      ...none,
      message_deletion: 2,
      announcement_deletion: 1,
    }),
    "2 lần xóa tin nhắn và 1 lần xóa thông báo sau thời điểm này sẽ được làm lại khi khôi phục.",
  );
});

test("backups older than 30 days are named for deletion, oldest first", () => {
  const now = new Date("2026-12-11T09:00:00+07:00");
  const backup = (folder, created) => ({
    folder,
    created,
    present: true,
    reachable: true,
    root: "E:\\",
  });
  const known = [
    backup("E:\\B\\cv-backup-3", "2026-11-30T08:00:00+00:00"),
    backup("E:\\B\\cv-backup-1", "2026-09-01T08:00:00+00:00"),
    backup("E:\\B\\cv-backup-2", "2026-11-10T08:00:00+00:00"),
    // Exactly 30 days is not older than 30 days.
    backup("E:\\B\\cv-backup-30", "2026-11-11T02:00:00+00:00"),
    backup("E:\\B\\cv-backup-x", "not a date"),
  ];
  const stale = staleBackups(known, now);
  assert.deepEqual(
    stale.map((item) => item.folder),
    ["E:\\B\\cv-backup-1", "E:\\B\\cv-backup-2"],
  );
  assert.deepEqual(staleBackups([], now), []);
  assert.equal(reminderText([]), "");
  assert.equal(
    reminderText(stale),
    "Có 2 bản sao lưu cũ hơn 30 ngày, chưa mã hóa. Hãy tự xóa bản không cần nữa.",
  );
  assert.equal(
    reminderText(stale.slice(0, 1)),
    "Có 1 bản sao lưu cũ hơn 30 ngày, chưa mã hóa. Hãy tự xóa bản không cần nữa.",
  );
});

// The runtime modules a backup, a check or a restore request goes through.
const RUNTIME = [
  "backup",
  "startup",
  "cluster",
  "journal",
  "secrets",
  "ports",
  "runtime",
  "layout",
  "ansi",
  "restore",
];
// Codes those modules can raise that never reach the panel, with the generic text as the
// fallback: they come only from a restore at an open, the copy before an upgrade (not offered
// in the panel), a first start, or with the application closed.
const NOT_FROM_THE_PANEL = new Set([
  "RESTORE_ROLLBACK_FAILED",
  "RESTORE_UNFINISHED",
  "RESTORE_JOURNAL_NOT_SYNCED",
  "RESTORE_JOURNAL_UNAVAILABLE",
  "PRE_UPGRADE_COPY_MISSING",
  "PRE_UPGRADE_NOT_FOR_THIS_VERSION",
  "CLUSTER_INITIALIZATION_FAILED",
  "SECRET_PROTECTION_FAILED",
  "LOOPBACK_PORT_UNAVAILABLE",
  "BACKUP_IN_PROGRESS",
]);
// Codes of the shell itself (src-tauri/src/backups.rs and jobs.rs) and of the runtime's
// command line.
const SHELL = [
  "BACKUP_BUSY",
  "BACKUP_CANCELLED",
  "BACKUP_UNAVAILABLE",
  "BACKUP_FAILED",
  "BACKUP_FORBIDDEN",
  "BACKUP_SOURCE_INVALID",
  "BACKUP_CHECK_BUSY",
  "BACKUP_DOCUMENT_MISSING",
  "BACKUP_DOCUMENT_DAMAGED",
  "RESTORE_CANCELLED",
  "MODELS_BUSY",
  "INTERNAL_ERROR",
];

function runtimeCodes() {
  const codes = new Set();
  for (const name of RUNTIME) {
    const source = readFileSync(
      new URL(`../apps/api/src/cv_api/standalone/${name}.py`, import.meta.url),
      "utf8",
    );
    for (const match of source.matchAll(/StandaloneError\("([A-Z0-9_]+)"\)/gu))
      codes.add(match[1]);
  }
  return codes;
}

test("every code a backup, a check or a restore request can report has a Vietnamese explanation", () => {
  const raised = runtimeCodes();
  assert.ok(raised.has("BACKUP_NO_ROOM") && raised.has("RESTORE_NO_ROOM"));
  for (const code of NOT_FROM_THE_PANEL)
    assert.ok(raised.has(code), `${code} is no longer raised`);
  for (const code of [...raised, ...SHELL]) {
    if (NOT_FROM_THE_PANEL.has(code)) continue;
    assert.ok(Object.hasOwn(BACKUP_MESSAGES, code), `${code} has no text`);
    assert.equal(backupMessage(code), BACKUP_MESSAGES[code], code);
    // Sentence case and no shouting.
    assert.match(backupMessage(code), /^\p{Lu}/u, code);
    assert.doesNotMatch(backupMessage(code), /!/u, code);
  }
  assert.ok(raised.has("BACKUP_SOURCE_UNREADABLE"));
  assert.match(backupMessage("BACKUP_SOURCE_UNREADABLE"), /ổ đĩa bị rút/u);
  assert.match(backupMessage("BACKUP_SOURCE_INVALID"), /đủ đường dẫn/u);
  assert.match(backupMessage("INTERNAL_ERROR"), /standalone-error\.log/u);
  assert.match(backupMessage("SOMETHING_NEW"), /SOMETHING_NEW/u);
  assert.match(backupMessage(null), /không rõ/u);
});

test("a screen opened after a backup or a check ended shows how it ended", () => {
  const made = {
    folder: "E:\\B\\cv-backup-1",
    created: "2026-12-11T08:00:00+00:00",
    schema: "0059_privacy_fence",
    documents: 3,
    bytes: 1000,
    protected: false,
    encrypted: false,
    notice: "…",
  };
  assert.deepEqual(
    doneOutcome({ ok: true, code: null, result: { backup: made } }),
    { made, message: "" },
  );
  assert.deepEqual(
    doneOutcome({ ok: false, code: "BACKUP_NO_ROOM", result: null }),
    { made: null, message: BACKUP_MESSAGES.BACKUP_NO_ROOM },
  );
  const found = [{ folder: "E:\\B\\cv-backup-1", compatible: "same" }];
  assert.deepEqual(
    inspectionOutcome({ folder: "E:\\B", result: { backups: found } }),
    { found, message: "" },
  );
  assert.deepEqual(
    inspectionOutcome({ folder: "E:\\B", result: { backups: [] } }),
    { found: [], message: "Không tìm thấy bản sao lưu trong thư mục này." },
  );
  assert.deepEqual(
    inspectionOutcome({ folder: "E:\\B", code: "BACKUP_DAMAGED" }),
    { found: null, message: BACKUP_MESSAGES.BACKUP_DAMAGED },
  );
  assert.deepEqual(
    inspectionOutcome({ folder: "E:\\B", code: "BACKUP_SOURCE_UNREADABLE" }),
    { found: null, message: BACKUP_MESSAGES.BACKUP_SOURCE_UNREADABLE },
  );
});

test("an old backup note distinguishes found, missing on a present drive, and an unreachable drive", () => {
  const item = {
    folder: "E:\\B\\cv-backup-1",
    created: "2026-09-01T08:00:00+00:00",
    present: true,
    reachable: true,
    root: "E:\\",
  };
  assert.equal(staleNote(item, "01/09/2026 15:00"), "Tạo lúc 01/09/2026 15:00");
  const missingOnPresent = { ...item, present: true, reachable: false };
  assert.equal(
    staleNote(missingOnPresent, "01/09/2026 15:00"),
    "Tạo lúc 01/09/2026 15:00. Không thấy trên ổ E:\\, bỏ qua nếu đã xóa hoặc cắm ổ chứa bản này.",
  );
  assert.equal(
    staleNote({ ...missingOnPresent, root: "C:\\" }, "01/09/2026 15:00"),
    "Tạo lúc 01/09/2026 15:00. Không thấy trên ổ C:\\, bỏ qua nếu đã xóa hoặc cắm ổ chứa bản này.",
  );
  const away = { ...item, present: false, reachable: false };
  assert.equal(
    staleNote(away, "01/09/2026 15:00"),
    "Tạo lúc 01/09/2026 15:00. Chưa truy cập được E:\\, hãy cắm ổ hoặc kết nối lại để kiểm tra.",
  );
  // Both missing-on-present and unplugged backups count for the 30-day reminder.
  assert.equal(
    staleBackups([missingOnPresent, away], new Date("2026-12-11")).length,
    2,
  );
});

test("without the desktop shell there is no backup panel", async () => {
  delete globalThis.__TAURI__;
  assert.equal(backupAvailable(), false);
  await assert.rejects(backupClient.status(), /BACKUP_UNAVAILABLE/u);
  await assert.rejects(
    backupClient.pickFolder("Chọn thư mục lưu bản sao lưu"),
    /FOLDER_UNAVAILABLE/u,
  );
});

test("the calls and events go through the shell", async () => {
  const calls = [];
  const handlers = {};
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command, args) => {
        calls.push([command, args]);
        if (command === "backup_restore") throw "RESTORE_CANCELLED";
        if (command === "backup_inspect") return { backups: [] };
        if (command === "backup_status") return { backups: [], busy: true };
        if (command === "pick_folder") return "  E:\\Sao lưu  ";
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
    assert.equal(backupAvailable(), true);
    assert.deepEqual(await backupClient.status(), { backups: [], busy: true });
    await backupClient.create("E:\\Sao lưu");
    assert.deepEqual(await backupClient.inspect("E:\\Sao lưu", true), {
      backups: [],
    });
    await backupClient.cancel();
    await assert.rejects(
      backupClient.restore("E:\\Sao lưu\\cv-backup-1"),
      /RESTORE_CANCELLED/u,
    );
    assert.equal(
      await backupClient.pickFolder("Chọn thư mục lưu bản sao lưu"),
      "E:\\Sao lưu",
    );
    assert.deepEqual(calls, [
      ["backup_status", undefined],
      ["backup_create", { folder: "E:\\Sao lưu" }],
      ["backup_inspect", { folder: "E:\\Sao lưu", verify: true }],
      ["backup_cancel", undefined],
      ["backup_restore", { folder: "E:\\Sao lưu\\cv-backup-1" }],
      ["pick_folder", { title: "Chọn thư mục lưu bản sao lưu" }],
    ]);
    const seen = [];
    const stop = await backupClient.listen(
      (progress) => seen.push(["progress", progress.stage]),
      (done) => seen.push(["done", done.ok, done.code]),
    );
    handlers["backup-progress"]({ payload: { stage: "database" } });
    handlers["backup-done"]({
      payload: { ok: false, code: "BACKUP_NO_ROOM", result: null },
    });
    assert.deepEqual(seen, [
      ["progress", "database"],
      ["done", false, "BACKUP_NO_ROOM"],
    ]);
    stop();
    assert.deepEqual(Object.keys(handlers), []);
  } finally {
    delete globalThis.__TAURI__;
  }
});

const { BackupPanel } = loadTsxModule(
  "apps/desktop/src/settings/backup-panel.tsx",
);

function inputForLabel(view, labelText) {
  const label = view.find(
    (node) => node.type === "label" && node.text() === labelText,
  );
  assert.ok(label, `missing label ${labelText}`);
  const input = view.find(
    (node) => node.type === "input" && node.props.id === label.props.htmlFor,
  );
  assert.ok(input, `missing input for ${labelText}`);
  return input;
}

function buttonNamed(view, text) {
  const button = view.find(
    (node) => node.type === "button" && node.text() === text,
  );
  assert.ok(button, `missing button ${text}`);
  return button;
}

test("delayed initial backup_status does not overwrite a fresh check error with an older inspection", async () => {
  let markRequested;
  const statusRequested = new Promise((resolve) => {
    markRequested = resolve;
  });
  let resolveStatus;
  const statusPending = new Promise((resolve) => {
    resolveStatus = resolve;
  });
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "backup_status") {
          markRequested();
          return statusPending;
        }
        if (command === "backup_inspect") throw "BACKUP_SOURCE_INVALID";
        return null;
      },
    },
    event: { listen: async () => () => undefined },
  };
  const view = mount(BackupPanel, {});
  try {
    await statusRequested;
    buttonNamed(view, "Khôi phục từ bản sao lưu…").props.onClick();
    await view.flush();
    const sourceInput = inputForLabel(view, "Thư mục chứa bản sao lưu");
    sourceInput.props.onChange({ target: { value: "khong-hop-le" } });
    await view.flush();

    const checkButton = buttonNamed(view, "Kiểm tra");
    assert.equal(Boolean(checkButton.props.disabled), false);
    checkButton.props.onClick();

    await view.waitFor(() =>
      view.text().includes(BACKUP_MESSAGES.BACKUP_SOURCE_INVALID),
    );

    resolveStatus({
      backups: [
        {
          folder: "E:\\LuuCu\\cv-backup-20250101-080000",
          created: "2025-01-01T08:00:00Z",
          present: false,
          reachable: false,
          root: "E:\\",
        },
      ],
      busy: false,
      progress: null,
      last: null,
      checking: null,
      inspection: {
        folder: "E:\\Cu",
        result: {
          backups: [
            {
              folder: "E:\\Cu\\cv-backup-20261201-090000",
              created: "2026-12-01T09:00:00Z",
              documents: 4,
              bytes: 1_500_000,
              compatible: "same",
            },
          ],
        },
      },
    });

    await view.waitFor(() => view.text().includes("Có 1 bản sao lưu"));
    await view.flush();

    const text = view.text();
    assert.ok(text.includes("E:\\LuuCu\\cv-backup-20250101-080000"));
    assert.ok(text.includes(BACKUP_MESSAGES.BACKUP_SOURCE_INVALID));
    assert.equal(text.includes("E:\\Cu\\cv-backup-20261201-090000"), false);
    const restoreButtons = view.findAll(
      (node) => node.type === "button" && node.text() === "Khôi phục…",
    );
    assert.equal(restoreButtons.length, 0);
    assert.equal(
      inputForLabel(view, "Thư mục chứa bản sao lưu").props.value,
      "khong-hop-le",
    );
  } finally {
    view.unmount();
    delete globalThis.__TAURI__;
  }
});

test("delayed initial backup_status does not overwrite a fresh backup error with an older result", async () => {
  let markRequested;
  const statusRequested = new Promise((resolve) => {
    markRequested = resolve;
  });
  let resolveStatus;
  const statusPending = new Promise((resolve) => {
    resolveStatus = resolve;
  });
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "backup_status") {
          markRequested();
          return statusPending;
        }
        if (command === "backup_create") throw "BACKUP_DESTINATION_INVALID";
        return null;
      },
    },
    event: { listen: async () => () => undefined },
  };
  const view = mount(BackupPanel, {});
  try {
    await statusRequested;
    const folderInput = inputForLabel(view, "Thư mục lưu bản sao lưu");
    folderInput.props.onChange({ target: { value: "khong-hop-le" } });
    await view.flush();

    const startButton = buttonNamed(view, "Sao lưu ngay");
    assert.equal(Boolean(startButton.props.disabled), false);
    startButton.props.onClick();

    await view.waitFor(() =>
      view.text().includes(BACKUP_MESSAGES.BACKUP_DESTINATION_INVALID),
    );

    resolveStatus({
      backups: [
        {
          folder: "E:\\LuuCu\\cv-backup-20250101-080000",
          created: "2025-01-01T08:00:00Z",
          present: false,
          reachable: false,
          root: "E:\\",
        },
      ],
      busy: false,
      progress: null,
      last: {
        run: nextRun(),
        ok: true,
        code: null,
        result: {
          backup: {
            folder: "E:\\Cu\\cv-backup-1",
            created: "2026-12-01T08:00:00Z",
            schema: "0059_privacy_fence",
            documents: 3,
            bytes: 1_000_000,
            protected: true,
            encrypted: false,
            notice: "",
          },
        },
      },
      checking: null,
      inspection: null,
    });

    await view.waitFor(() => view.text().includes("Có 1 bản sao lưu"));
    await view.flush();

    const text = view.text();
    assert.ok(text.includes(BACKUP_MESSAGES.BACKUP_DESTINATION_INVALID));
    assert.equal(text.includes("Đã sao lưu lúc"), false);
    assert.equal(text.includes("E:\\Cu\\cv-backup-1"), false);
    assert.equal(
      inputForLabel(view, "Thư mục lưu bản sao lưu").props.value,
      "khong-hop-le",
    );
  } finally {
    view.unmount();
    delete globalThis.__TAURI__;
  }
});

test("BACKUP_BUSY keeps busy state and notice when initial backup_status arrives late", async () => {
  const busyText = BACKUP_MESSAGES.BACKUP_BUSY;
  const handlers = {};
  let statusCalls = 0;
  let markRequested;
  const statusRequested = new Promise((resolve) => {
    markRequested = resolve;
  });
  let resolveFirstStatus;
  const firstStatusPending = new Promise((resolve) => {
    resolveFirstStatus = resolve;
  });
  const finishedBackup = {
    folder: "E:\\Moi\\cv-backup-20261220-100000",
    created: "2026-12-20T10:00:00Z",
    schema: "0059_privacy_fence",
    documents: 2,
    bytes: 500_000,
    protected: true,
    encrypted: false,
    notice: "",
  };
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "backup_status") {
          statusCalls += 1;
          if (statusCalls === 1) {
            markRequested();
            return firstStatusPending;
          }
          return {
            backups: [],
            busy: false,
            progress: null,
            last: null,
            checking: null,
            inspection: {
              folder: "E:\\Cu",
              result: {
                backups: [
                  {
                    folder: "E:\\Cu\\cv-backup-stale",
                    created: "2026-12-01T09:00:00Z",
                    compatible: "same",
                  },
                ],
              },
            },
          };
        }
        if (command === "backup_create") throw "BACKUP_BUSY";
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
  const view = mount(BackupPanel, {});
  try {
    await statusRequested;
    const folderInput = inputForLabel(view, "Thư mục lưu bản sao lưu");
    folderInput.props.onChange({ target: { value: "E:\\Moi" } });
    await view.flush();

    buttonNamed(view, "Sao lưu ngay").props.onClick();

    await view.waitFor(() => view.text().includes(busyText));
    assert.ok(buttonNamed(view, "Dừng"));
    assert.equal(
      Boolean(buttonNamed(view, "Sao lưu ngay").props.disabled),
      true,
    );

    resolveFirstStatus({
      backups: [
        {
          folder: "E:\\LuuCu\\cv-backup-20250101-080000",
          created: "2025-01-01T08:00:00Z",
          present: false,
          reachable: false,
          root: "E:\\",
        },
      ],
      busy: true,
      progress: { stage: "database" },
      last: null,
      checking: null,
      inspection: null,
    });

    await view.waitFor(() => view.text().includes("Có 1 bản sao lưu"));
    await view.flush();
    assert.ok(view.text().includes(busyText));
    assert.ok(buttonNamed(view, "Dừng"));

    handlers["backup-done"]({
      payload: { ok: true, code: null, result: { backup: finishedBackup } },
    });

    await view.waitFor(() =>
      view.text().includes("E:\\Moi\\cv-backup-20261220-100000"),
    );
    await view.waitFor(() => !view.text().includes("Có 1 bản sao lưu"));
    assert.equal(view.text().includes(busyText), false);
    assert.equal(view.text().includes("E:\\Cu\\cv-backup-stale"), false);
    const stopButtons = view.findAll(
      (node) => node.type === "button" && node.text() === "Dừng",
    );
    assert.equal(stopButtons.length, 0);
  } finally {
    view.unmount();
    delete globalThis.__TAURI__;
  }
});

test("N4 & N5: BackupPanel folds details and restore, prefills source from newest backup, and uses folder chooser buttons", async () => {
  const calls = [];
  let nextPick = "F:\\USB-Backup";
  let failPick = false;
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command, args) => {
        calls.push([command, args]);
        if (command === "backup_status") {
          return {
            backups: [
              {
                folder: "E:\\Sao lưu CV\\cv-backup-recent",
                created: new Date().toISOString(),
                present: true,
                reachable: true,
                root: "E:\\",
              },
            ],
            busy: false,
            progress: null,
            last: null,
            checking: null,
            inspection: null,
          };
        }
        if (command === "pick_folder") {
          if (failPick) throw "FOLDER_UNAVAILABLE";
          return nextPick;
        }
        return null;
      },
    },
    event: { listen: async () => () => undefined },
  };
  const view = mount(BackupPanel, {});
  try {
    await view.waitFor(
      () =>
        inputForLabel(view, "Thư mục lưu bản sao lưu").props.value ===
        "E:\\Sao lưu CV",
    );
    // Visible concise intro, warning and USB hint; details and restore folds start closed.
    const initialText = view.text();
    assert.ok(
      initialText.includes(
        "Chỉ khôi phục được trên chính máy và tài khoản Windows này.",
      ),
    );
    assert.ok(
      initialText.includes(
        "Bản sao lưu không được mã hóa: ai mở được thư mục là đọc được hồ sơ. Hãy cất ở nơi an toàn.",
      ),
    );
    assert.ok(initialText.includes("Nên chọn USB hoặc ổ đĩa khác."));
    assert.equal(buttonNamed(view, "Chi tiết").props["aria-expanded"], false);
    assert.equal(
      buttonNamed(view, "Khôi phục từ bản sao lưu…").props["aria-expanded"],
      false,
    );
    assert.equal(initialText.includes("mật khẩu đã băm"), false);
    assert.equal(
      initialText.includes(
        "Khôi phục sẽ thay toàn bộ dữ liệu hiện tại bằng dữ liệu lúc sao lưu.",
      ),
      false,
    );

    // Opening "Chi tiết" reveals the full detailed sentences in order.
    buttonNamed(view, "Chi tiết").props.onClick();
    await view.flush();
    assert.equal(buttonNamed(view, "Chi tiết").props["aria-expanded"], true);
    const detailsText = view.text();
    const expectedDetails = [
      "Bản sao lưu không được mã hóa: ai mở được thư mục là đọc được hồ sơ, CV và mật khẩu đã băm.",
      "Khôi phục thay toàn bộ dữ liệu hiện tại bằng dữ liệu lúc sao lưu, rồi mọi người phải đăng nhập lại.",
      "Khóa tài khoản, đổi hay đặt lại mật khẩu sau lúc sao lưu sẽ mất, cần làm lại.",
      "Bản sao lưu cũ vẫn chứa dữ liệu của người đã bị xóa. Hãy tự xóa bản không cần nữa.",
    ];
    let lastPos = -1;
    for (const line of expectedDetails) {
      const pos = detailsText.indexOf(line);
      assert.ok(pos > lastPos, `missing or out-of-order detail: ${line}`);
      lastPos = pos;
    }

    // Backup "Chọn thư mục…" fills the backup field; null cancel keeps it.
    buttonNamed(view, "Chọn thư mục…").props.onClick();
    await view.waitFor(
      () =>
        inputForLabel(view, "Thư mục lưu bản sao lưu").props.value ===
        "F:\\USB-Backup",
    );
    nextPick = null;
    buttonNamed(view, "Chọn thư mục…").props.onClick();
    await view.flush();
    assert.equal(
      inputForLabel(view, "Thư mục lưu bản sao lưu").props.value,
      "F:\\USB-Backup",
    );

    // Opening "Khôi phục từ bản sao lưu…" shows both key warnings and prefilled source path.
    buttonNamed(view, "Khôi phục từ bản sao lưu…").props.onClick();
    await view.flush();
    assert.ok(
      view
        .text()
        .includes(
          "Khôi phục sẽ thay toàn bộ dữ liệu hiện tại bằng dữ liệu lúc sao lưu.",
        ),
    );
    assert.ok(
      view
        .text()
        .includes(
          "Khóa tài khoản, đổi hay đặt lại mật khẩu sau lúc sao lưu sẽ mất, cần làm lại.",
        ),
    );
    assert.equal(
      inputForLabel(view, "Thư mục chứa bản sao lưu").props.value,
      "E:\\Sao lưu CV",
    );

    // Restore "Chọn thư mục…" fills source field, and errors fall back cleanly to typing.
    const pickButtons = view.findAll(
      (node) => node.type === "button" && node.text() === "Chọn thư mục…",
    );
    assert.equal(pickButtons.length, 2);
    nextPick = "G:\\Restore-Source";
    pickButtons[1].props.onClick();
    await view.waitFor(
      () =>
        inputForLabel(view, "Thư mục chứa bản sao lưu").props.value ===
        "G:\\Restore-Source",
    );

    failPick = true;
    pickButtons[1].props.onClick();
    await view.waitFor(() =>
      view
        .text()
        .includes(
          "Chưa mở được cửa sổ chọn thư mục. Bạn có thể gõ đường dẫn trực tiếp.",
        ),
    );
    assert.equal(
      inputForLabel(view, "Thư mục chứa bản sao lưu").props.value,
      "G:\\Restore-Source",
    );
    assert.ok(
      calls.some(
        ([cmd, args]) =>
          cmd === "pick_folder" &&
          args?.title === "Chọn thư mục lưu bản sao lưu",
      ),
    );
    assert.ok(
      calls.some(
        ([cmd, args]) =>
          cmd === "pick_folder" &&
          args?.title === "Chọn thư mục chứa bản sao lưu",
      ),
    );
  } finally {
    view.unmount();
    delete globalThis.__TAURI__;
  }
});

test("N4: restore fold opens by itself when a check is running", async () => {
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "backup_status") {
          return {
            backups: [],
            busy: false,
            progress: null,
            last: null,
            checking: "E:\\KiemTra",
            inspection: null,
          };
        }
        return null;
      },
    },
    event: { listen: async () => () => undefined },
  };
  const view = mount(BackupPanel, {});
  try {
    await view.waitFor(
      () =>
        buttonNamed(view, "Khôi phục từ bản sao lưu…").props[
          "aria-expanded"
        ] === true,
    );
    assert.equal(
      inputForLabel(view, "Thư mục chứa bản sao lưu").props.value,
      "E:\\KiemTra",
    );
    assert.ok(view.text().includes("Đang kiểm tra mã của từng tệp"));
  } finally {
    view.unmount();
    delete globalThis.__TAURI__;
  }
});

test("restore fold re-opens when a check finishes with results or an error after being folded", async () => {
  let resolveInspect;
  let rejectInspect;
  let inspectCalls = 0;
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "backup_status") {
          return {
            backups: [],
            busy: false,
            progress: null,
            last: null,
            checking: null,
            inspection: null,
          };
        }
        if (command === "backup_inspect") {
          inspectCalls += 1;
          return new Promise((resolve, reject) => {
            resolveInspect = resolve;
            rejectInspect = reject;
          });
        }
        return null;
      },
    },
    event: { listen: async () => () => undefined },
  };
  const view = mount(BackupPanel, {});
  try {
    await view.flush();
    buttonNamed(view, "Khôi phục từ bản sao lưu…").props.onClick();
    await view.flush();
    inputForLabel(view, "Thư mục chứa bản sao lưu").props.onChange({
      target: { value: "E:\\KiemTra" },
    });
    await view.flush();

    buttonNamed(view, "Kiểm tra").props.onClick();
    await view.waitFor(() => inspectCalls === 1);
    assert.equal(
      buttonNamed(view, "Khôi phục từ bản sao lưu…").props["aria-expanded"],
      true,
    );

    // Fold while the check is still running.
    buttonNamed(view, "Khôi phục từ bản sao lưu…").props.onClick();
    await view.flush();
    assert.equal(
      buttonNamed(view, "Khôi phục từ bản sao lưu…").props["aria-expanded"],
      false,
    );

    // When found backups arrive, the fold re-opens automatically.
    resolveInspect({
      backups: [
        {
          folder: "E:\\KiemTra\\cv-backup-20261220-100000",
          created: "2026-12-20T10:00:00Z",
          compatible: "same",
        },
      ],
    });
    await view.waitFor(
      () =>
        buttonNamed(view, "Khôi phục từ bản sao lưu…").props[
          "aria-expanded"
        ] === true,
    );
    assert.ok(view.text().includes("E:\\KiemTra\\cv-backup-20261220-100000"));

    // Start another check, fold while running, then fail -> fold re-opens with the error.
    buttonNamed(view, "Kiểm tra").props.onClick();
    await view.waitFor(() => inspectCalls === 2);
    buttonNamed(view, "Khôi phục từ bản sao lưu…").props.onClick();
    await view.flush();
    assert.equal(
      buttonNamed(view, "Khôi phục từ bản sao lưu…").props["aria-expanded"],
      false,
    );
    rejectInspect("BACKUP_SOURCE_UNREADABLE");
    await view.waitFor(
      () =>
        buttonNamed(view, "Khôi phục từ bản sao lưu…").props[
          "aria-expanded"
        ] === true,
    );
    assert.ok(view.text().includes(BACKUP_MESSAGES.BACKUP_SOURCE_UNREADABLE));
  } finally {
    view.unmount();
    delete globalThis.__TAURI__;
  }
});

test("folder chooser buttons stay focusable with aria-disabled while picking, keep focus on cancel, and focus the path input on pick", async () => {
  let pickCalls = 0;
  let resolvePick;
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "backup_status") {
          return {
            backups: [],
            busy: false,
            progress: null,
            last: null,
            checking: null,
            inspection: null,
          };
        }
        if (command === "pick_folder") {
          pickCalls += 1;
          return new Promise((resolve) => {
            resolvePick = resolve;
          });
        }
        return null;
      },
    },
    event: { listen: async () => () => undefined },
  };
  const view = mount(BackupPanel, {});
  try {
    await view.flush();
    // 1. Backup folder chooser button: stays non-disabled with aria-disabled while picking.
    const backupPickBtn = buttonNamed(view, "Chọn thư mục…");
    backupPickBtn.focus();
    backupPickBtn.props.onClick();
    await view.flush();
    assert.equal(pickCalls, 1);
    assert.equal(
      Boolean(buttonNamed(view, "Chọn thư mục…").props.disabled),
      false,
    );
    assert.equal(
      buttonNamed(view, "Chọn thư mục…").props["aria-disabled"],
      true,
    );
    assert.equal(globalThis.document.activeElement, backupPickBtn);
    // Re-entering while picking is ignored.
    buttonNamed(view, "Chọn thư mục…").props.onClick();
    await view.flush();
    assert.equal(pickCalls, 1);

    // Cancel keeps focus on the button.
    resolvePick(null);
    await view.waitFor(
      () => !buttonNamed(view, "Chọn thư mục…").props["aria-disabled"],
    );
    assert.equal(globalThis.document.activeElement, backupPickBtn);

    // Successful pick fills the backup input and moves focus to it.
    backupPickBtn.props.onClick();
    await view.flush();
    assert.equal(pickCalls, 2);
    resolvePick("F:\\Backup-Picked");
    await view.waitFor(
      () =>
        inputForLabel(view, "Thư mục lưu bản sao lưu").props.value ===
        "F:\\Backup-Picked",
    );
    assert.equal(
      globalThis.document.activeElement,
      inputForLabel(view, "Thư mục lưu bản sao lưu"),
    );

    // 2. Restore folder chooser button behaves identically.
    buttonNamed(view, "Khôi phục từ bản sao lưu…").props.onClick();
    await view.flush();
    const restorePickBtn = () =>
      view.findAll(
        (node) => node.type === "button" && node.text() === "Chọn thư mục…",
      )[1];
    const btn = restorePickBtn();
    btn.focus();
    btn.props.onClick();
    await view.flush();
    assert.equal(pickCalls, 3);
    assert.equal(Boolean(restorePickBtn().props.disabled), false);
    assert.equal(restorePickBtn().props["aria-disabled"], true);
    assert.equal(globalThis.document.activeElement, btn);
    restorePickBtn().props.onClick();
    await view.flush();
    assert.equal(pickCalls, 3);

    resolvePick(null);
    await view.waitFor(() => !restorePickBtn().props["aria-disabled"]);
    assert.equal(globalThis.document.activeElement, btn);

    btn.props.onClick();
    await view.flush();
    resolvePick("G:\\Restore-Picked");
    await view.waitFor(
      () =>
        inputForLabel(view, "Thư mục chứa bản sao lưu").props.value ===
        "G:\\Restore-Picked",
    );
    assert.equal(
      globalThis.document.activeElement,
      inputForLabel(view, "Thư mục chứa bản sao lưu"),
    );
  } finally {
    view.unmount();
    delete globalThis.__TAURI__;
  }
});
