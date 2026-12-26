import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const h = React.createElement;
const noop = () => {};

function resolveTsTarget(basePath) {
  for (const ext of [
    "",
    ".ts",
    ".tsx",
    ".js",
    ".mjs",
    "/index.tsx",
    "/index.ts",
  ]) {
    const candidate = basePath + ext;
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".css")) {
      return {
        url: "data:text/javascript,export default {};",
        shortCircuit: true,
      };
    }
    if (specifier === "@cv/ui") {
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/index.tsx"),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/ui/components/")) {
      const rel = specifier.slice("@cv/ui/components/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/components", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/ui/reference/")) {
      const rel = specifier.slice("@cv/ui/reference/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/reference", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/ui/lib/")) {
      const rel = specifier.slice("@cv/ui/lib/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/lib", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier === "@cv/ui/presentation") {
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/presentation.ts"),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/api-client/")) {
      const rel = specifier.slice("@cv/api-client/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/api-client/src", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentFile = fileURLToPath(context.parentURL);
      if (!parentFile.includes(`${path.sep}node_modules${path.sep}`)) {
        const target = resolveTsTarget(
          path.resolve(path.dirname(parentFile), specifier),
        );
        if (target) return { url: target, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (
      url.startsWith("file:") &&
      (url.endsWith(".tsx") || url.endsWith(".ts"))
    ) {
      const filePath = fileURLToPath(url);
      if (!filePath.includes(`${path.sep}node_modules${path.sep}`)) {
        const source = readFileSync(filePath, "utf8");
        const { outputText } = ts.transpileModule(source, {
          fileName: filePath,
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
          },
        });
        return { format: "module", source: outputText, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const TEST_CONFIG = {
  profile: "standalone",
  realm_key: "synthetic-settings-screens",
  execution_mode: "standalone",
  api_origin: "http://127.0.0.1:1",
  request_timeout_ms: 1000,
  company_ui: { session_recheck_ms: 60_000 },
  document_upload: { progress_interval_ms: 1000 },
  batch_screening: { progress_interval_ms: 1000 },
  screening: { board_poll_ms: 5000, ai_queue_order: "fifo" },
};

const { SettingsSection } =
  await import("../apps/desktop/src/settings/shell-settings.tsx");
const { DefaultPoliciesPanel } =
  await import("../apps/desktop/src/companies/default-policies.tsx");
const { ModelsPanel } =
  await import("../apps/desktop/src/settings/models-panel.tsx");
const { BackupPanel } =
  await import("../apps/desktop/src/settings/backup-panel.tsx");
const { StaffAccounts } =
  await import("../apps/desktop/src/accounts/workspace.tsx");
const { StaffAccountsCard } =
  await import("../apps/desktop/src/accounts/table-view.tsx");
const { formatTimestamp } = await import("../apps/desktop/src/format.ts");
const { PasswordChangeScreen } =
  await import("../apps/desktop/src/accounts/password-change-form.tsx");
const { SupportWorkspaceView } =
  await import("../apps/desktop/src/support/workspace.tsx");
const { AnnouncementsWorkspaceView } =
  await import("../apps/desktop/src/announcements/workspace.tsx");
const { MemorySessionState } = await import("@cv/api-client/session");
const { UIProvider } = await import("@cv/ui");

const render = (element) =>
  renderToStaticMarkup(h(UIProvider, { persist: false }, element));

const VIETNAMESE_DIACRITIC =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/iu;

function assertNoVietnameseInFontMono(html, label) {
  const re =
    /<([a-z0-9]+)\b[^>]*class="[^"]*\bfont-mono\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/gu;
  for (const match of html.matchAll(re)) {
    const innerText = match[2].replace(/<[^>]+>/gu, "");
    assert.equal(
      VIETNAMESE_DIACRITIC.test(innerText),
      false,
      `${label}: Vietnamese text must not render inside font-mono (got "${innerText}")`,
    );
  }
}

function makeSession(overrides = {}) {
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000011",
    tenant_id: "00000000-0000-4000-8000-000000000012",
    user_id: "00000000-0000-4000-8000-000000000013",
    session_id: "00000000-0000-4000-8000-000000000014",
    login_name: "admin.linh",
    display_name: "Phạm Thùy Linh",
    role: "admin",
    expires_at: "2099-01-01T00:00:00Z",
    ...overrides,
  };
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: TEST_CONFIG.realm_key,
    mode: "standalone",
    origin: TEST_CONFIG.api_origin,
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), { token: "synthetic-token", identity });
  return { session, identity };
}

function makeAccess({
  identityOverrides = {},
  message = "",
  policiesPending = false,
} = {}) {
  const { session, identity } = makeSession(identityOverrides);
  const snapshot = Object.freeze({
    state: "active",
    message,
    pending: false,
    identity,
  });
  return {
    configuration: TEST_CONFIG,
    session,
    policiesPending,
    passwordLimits: null,
    snapshot: () => snapshot,
    subscribe: () => noop,
    initialize: async () => {},
    logout: async () => {},
    recheck: async () => true,
    ensureDefaultPolicies: async () => true,
  };
}

test("SettingsSection, ModelsPanel, and BackupPanel preserve data-cv-screen, permissions, warnings, and non-monospace Vietnamese copy", async () => {
  const adminAccess = makeAccess();
  globalThis.__TAURI__ = {
    core: { invoke: async () => null },
    event: { listen: async () => noop },
  };
  try {
    const adminHtml = render(
      h(SettingsSection, {
        access: adminAccess,
        configuration: TEST_CONFIG,
        snapshot: adminAccess.snapshot(),
        shellAccessValue: null,
        role: "Quản trị viên",
        sessionId: adminAccess.snapshot().identity.session_id,
        passwordDialogOpen: false,
        onOpenPasswordDialog: noop,
        onClosePasswordDialog: noop,
        onPasswordChanged: noop,
      }),
    );
    assert.ok(adminHtml.includes('data-cv-screen=""'));
    assert.match(adminHtml, /<h1\b[^>]*tabindex="-1"[^>]*>Cài đặt<\/h1>/u);
    assert.ok(adminHtml.includes("Tài khoản, AI, sao lưu và cập nhật."));
    assert.ok(adminHtml.includes("Tài khoản của bạn"));
    assert.equal(adminHtml.includes("Phiên làm việc"), false);
    assert.ok(adminHtml.includes("admin.linh"));
    assert.ok(adminHtml.includes("Phạm Thùy Linh"));
    assert.equal(adminHtml.includes("Kiểm tra lại phiên"), false);
    assert.equal(adminHtml.includes("Dữ liệu lưu trên máy này"), false);
    assert.ok(adminHtml.includes("Đổi mật khẩu"));
    assert.ok(adminHtml.includes("Mô hình AI"));
    assert.equal(adminHtml.includes("Sao lưu: chưa có bản nào"), false);
    assert.ok(adminHtml.includes("Sao lưu và khôi phục"));
    assert.equal(adminHtml.includes("Chính sách riêng tư mặc định"), false);
    assert.ok(adminHtml.includes("Tài khoản nhân viên"));
    assert.ok(
      adminHtml.indexOf("Tài khoản của bạn") <
        adminHtml.indexOf("Tài khoản nhân viên") &&
        adminHtml.indexOf("Tài khoản nhân viên") <
          adminHtml.indexOf("Mô hình AI") &&
        adminHtml.indexOf("Mô hình AI") <
          adminHtml.indexOf("Sao lưu và khôi phục"),
      "SettingsSection must render account card, StaffAccounts, models, then backup",
    );
    assertNoVietnameseInFontMono(adminHtml, "SettingsSection admin");

    const recruiterAccess = makeAccess({
      identityOverrides: {
        login_name: "recruiter.anh",
        display_name: "Nguyễn Minh Anh",
        role: "recruiter",
      },
      message: "Tạm mất kết nối máy chủ.",
    });
    const recruiterHtml = render(
      h(SettingsSection, {
        access: recruiterAccess,
        configuration: TEST_CONFIG,
        snapshot: recruiterAccess.snapshot(),
        shellAccessValue: null,
        role: "Nhân viên tuyển dụng",
        sessionId: recruiterAccess.snapshot().identity.session_id,
        passwordDialogOpen: false,
        onOpenPasswordDialog: noop,
        onClosePasswordDialog: noop,
        onPasswordChanged: noop,
      }),
    );
    assert.ok(recruiterHtml.includes("Tài khoản của bạn"));
    assert.ok(recruiterHtml.includes("Tạm mất kết nối máy chủ."));
    assert.equal(recruiterHtml.includes("Kiểm tra lại phiên"), false);
    assert.equal(recruiterHtml.includes("Mô hình AI"), false);
    assert.equal(recruiterHtml.includes("Sao lưu và khôi phục"), false);
    assert.equal(recruiterHtml.includes("Chính sách riêng tư mặc định"), false);
    assert.ok(recruiterHtml.includes("Tài khoản nhân viên"));
  } finally {
    delete globalThis.__TAURI__;
  }

  const modelsHtml = render(h(ModelsPanel, {}));
  assert.ok(modelsHtml.includes('data-cv-screen=""'));
  assert.ok(modelsHtml.includes("Mô hình AI"));
  assert.ok(
    modelsHtml.includes(
      "Tải một lần khoảng 5,6 GB, sau đó AI chạy trực tiếp trên máy không cần mạng.",
    ),
  );
  assert.ok(modelsHtml.includes("Cách khác và chi tiết"));
  assert.equal(modelsHtml.includes("CV-Manager-models"), false);
  assert.equal(modelsHtml.includes("Nhập từ thư mục"), false);
  assertNoVietnameseInFontMono(modelsHtml, "ModelsPanel");

  const backupHtml = render(h(BackupPanel, {}));
  assert.ok(backupHtml.includes('data-cv-screen=""'));
  assert.ok(backupHtml.includes("Sao lưu và khôi phục"));
  assert.ok(
    backupHtml.includes(
      "Chỉ khôi phục được trên chính máy và tài khoản Windows này.",
    ),
  );
  assert.ok(backupHtml.includes("Bản sao lưu không được mã hóa:"));
  assert.ok(backupHtml.includes("Nên chọn USB hoặc ổ đĩa khác."));
  assert.ok(backupHtml.includes("Chi tiết"));
  assert.ok(backupHtml.includes("Khôi phục từ bản sao lưu…"));
  assert.equal(
    backupHtml.includes(
      "Bản sao lưu cũ vẫn chứa dữ liệu của người đã bị xóa. Hãy tự xóa bản không cần nữa.",
    ),
    false,
  );
  assertNoVietnameseInFontMono(backupHtml, "BackupPanel SSR");

  // Mounted BackupPanel with stale >30-day backups and restorable/incompatible inspection results.
  const { BackupPanel: MountedBackupPanel } = loadTsxModule(
    "apps/desktop/src/settings/backup-panel.tsx",
  );
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "backup_status") {
          return {
            busy: false,
            checking: null,
            progress: null,
            last: null,
            backups: [
              {
                folder: "E:\\Sao lưu cũ\\cv-backup-20250101-080000",
                created: "2025-01-01T08:00:00Z",
                present: false,
                reachable: false,
                root: "E:\\",
              },
            ],
            inspection: {
              folder: "E:\\Sao lưu cũ",
              result: {
                backups: [
                  {
                    folder: "E:\\Sao lưu cũ\\cv-backup-20250101-080000",
                    created: "2025-01-01T08:00:00Z",
                    documents: 4,
                    bytes: 1_500_000,
                    compatible: "same",
                    changes_after: {
                      erasure: 2,
                      withdrawal: 0,
                      policy_revocation: 0,
                      message_deletion: 1,
                      announcement_deletion: 0,
                    },
                  },
                  {
                    folder: "E:\\Sao lưu cũ\\cv-backup-other",
                    created: "2025-01-02T08:00:00Z",
                    compatible: "other_installation",
                  },
                ],
              },
            },
          };
        }
        return null;
      },
    },
    event: { listen: async () => noop },
  };
  const backupView = mount(MountedBackupPanel, {});
  try {
    await backupView.waitFor(() =>
      backupView.text().includes("E:\\Sao lưu cũ\\cv-backup-20250101-080000"),
    );
    const text = backupView.text();
    assert.match(text, /Có 1 bản sao lưu/u);
    assert.match(text, /Chưa truy cập được E:\\/u);
    assert.match(text, /Khôi phục được/u);
    assert.match(text, /Không khôi phục được/u);
    assert.match(
      text,
      /2 lần xóa ứng viên và 1 lần xóa tin nhắn sau thời điểm này sẽ được làm lại khi khôi phục\./u,
    );
    const restoreButtons = backupView.findAll(
      (n) => n.type === "button" && n.text() === "Khôi phục…",
    );
    assert.equal(restoreButtons.length, 1);
  } finally {
    backupView.unmount();
    delete globalThis.__TAURI__;
  }
});

test("Accounts screens and dialogs preserve data-cv-screen, focus/escape rules, and warning copy", async () => {
  const { session } = makeSession();
  const blockedHtml = render(
    h(StaffAccounts, { session, blocked: true, recheckMs: 60_000 }),
  );
  assert.ok(blockedHtml.includes('data-cv-screen=""'));
  assert.ok(blockedHtml.includes('role="alert"'));
  assert.ok(blockedHtml.includes("Kiểm tra lại quyền"));

  const loadingHtml = render(
    h(StaffAccounts, { session, blocked: false, recheckMs: 60_000 }),
  );
  assert.ok(loadingHtml.includes('data-cv-screen=""'));
  assert.ok(loadingHtml.includes('role="status"'));
  assert.ok(loadingHtml.includes("Đang xác nhận quyền quản lý…"));

  const screenHtml = render(
    h(PasswordChangeScreen, {
      session,
      onCompleted: noop,
      onLogout: noop,
    }),
  );
  const mainOpen = /<main\b([^>]*)>/u.exec(screenHtml);
  assert.ok(mainOpen, "PasswordChangeScreen must render <main>");
  assert.ok(mainOpen[1].includes('id="workspace-main"'));
  assert.equal(
    mainOpen[1].includes("data-cv-screen"),
    false,
    "<main id='workspace-main'> must never carry data-cv-screen",
  );
  assert.ok(screenHtml.includes('data-cv-screen=""'));
  assertNoVietnameseInFontMono(screenHtml, "PasswordChangeScreen");

  // Mounted AccountEditorDialog (edit own + disable confirm + revision conflict) & ResetDialog.
  const { AccountEditorDialog } = loadTsxModule(
    "apps/desktop/src/accounts/editor-dialog.tsx",
  );
  const { ResetDialog } = loadTsxModule(
    "apps/desktop/src/accounts/reset-dialog.tsx",
  );
  const { SessionsDialog } = loadTsxModule(
    "apps/desktop/src/accounts/sessions-dialog.tsx",
  );
  const sampleStaff = {
    user_id: "00000000-0000-4000-8000-000000000099",
    login_name: "lan.nguyen",
    display_name: "Nguyễn Lan",
    role: "admin",
    active: true,
    revision: 2,
  };
  const sampleAccess = {
    identity: session.identity(),
    permissions: ["staff.manage"],
    assignable_roles: [
      { value: "admin", label: "Quản trị viên" },
      { value: "recruiter", label: "Tuyển dụng" },
    ],
    constraints: {
      password_min_characters: 15,
      password_max_characters: 128,
      login_min_characters: 3,
      login_max_characters: 64,
      login_pattern: "^[a-z0-9._-]+$",
      page_size: 50,
      staff_limit: 200,
    },
  };

  const editorView = mount(AccountEditorDialog, {
    editor: {
      kind: "edit",
      base: sampleStaff,
      role: "admin",
      active: false,
      displayName: "Nguyễn Lan",
    },
    access: sampleAccess,
    own: true,
    locked: false,
    password: "",
    visible: false,
    nameProblem: "",
    formError: "",
    conflict: true,
    confirmedDisable: false,
    command: null,
    reading: false,
    error: "",
    more: false,
    latest: { ...sampleStaff, revision: 3 },
    onEditorChange: noop,
    onPasswordChange: noop,
    onToggleVisible: noop,
    onNameProblemChange: noop,
    onConfirmedDisableChange: noop,
    onSubmit: noop,
    onRetryCommand: noop,
    onReloadList: noop,
    onLoadMore: noop,
    onUseLatest: noop,
    onClose: noop,
  });
  try {
    const dialog = editorView.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    assert.equal(dialog.props["data-cv-screen"], "");
    assert.ok(editorView.text().includes("Xác nhận vô hiệu hóa tài khoản này"));
    assert.ok(editorView.text().includes("Cho phép đăng nhập"));
    assert.equal(editorView.text().includes("Tài khoản hoạt động"), false);
    assert.ok(
      editorView
        .text()
        .includes("Bạn chỉ đổi được tên hiển thị của chính mình."),
    );
    assert.ok(editorView.text().includes("Dùng phiên bản hiện tại"));
  } finally {
    editorView.unmount();
  }

  const resetView = mount(ResetDialog, {
    base: sampleStaff,
    limits: sampleAccess.constraints,
    password: "",
    repeat: "",
    onPassword: noop,
    onRepeat: noop,
    error: "",
    command: null,
    locked: false,
    onSubmit: noop,
    onRetry: noop,
    onClose: noop,
  });
  try {
    const dialog = resetView.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    assert.equal(dialog.props["data-cv-screen"], "");
    assert.match(resetView.text(), /Báo mật khẩu mới cho họ/u);
    assert.doesNotMatch(resetView.text(), /Ghi lại mật khẩu mới/u);
    assert.match(resetView.text(), /bắt buộc đổi mật khẩu mới/u);
    assert.match(resetView.text(), /quản trị viên/u);
  } finally {
    resetView.unmount();
  }

  const sessionServer = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === `/staff/v1/users/${sampleStaff.user_id}/sessions`) {
      res.end(
        JSON.stringify({
          user_id: sampleStaff.user_id,
          as_of: "2026-12-20T09:00:00Z",
          sessions: [
            {
              session_id: "sess-1",
              created_at: "2026-12-20T08:00:00Z",
              expires_at: "2026-12-20T16:00:00Z",
              state: "active",
              end_reason: null,
              ended_at: null,
              current: false,
            },
            {
              session_id: "sess-2",
              created_at: "2026-12-19T08:00:00Z",
              expires_at: "2026-12-19T16:00:00Z",
              state: "ended",
              end_reason: "logout",
              ended_at: "2026-12-19T12:00:00Z",
              current: false,
            },
          ],
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise((resolve) => sessionServer.listen(0, "127.0.0.1", resolve));
  const liveSession = new MemorySessionState({
    instanceId: session.identity().instance_id,
    realmKey: TEST_CONFIG.realm_key,
    mode: "standalone",
    origin: `http://127.0.0.1:${sessionServer.address().port}`,
    timeoutMs: 1000,
  });
  liveSession.accept(liveSession.ticket(), {
    token: "synthetic-sessions-token",
    identity: session.identity(),
  });
  const sessionsView = mount(SessionsDialog, {
    session: liveSession,
    base: sampleStaff,
    own: false,
    command: null,
    reloadToken: 0,
    notice: null,
    onRevokeAll: noop,
    onRetry: noop,
    onClose: noop,
  });
  try {
    await sessionsView.waitFor(() =>
      sessionsView.text().includes("Đăng xuất khỏi mọi nơi"),
    );
    const dialog = sessionsView.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    assert.equal(dialog.props["data-cv-screen"], "");
    assert.ok(sessionsView.text().includes("Các lần đăng nhập của Nguyễn Lan"));
    assert.ok(sessionsView.text().includes("Đăng xuất lần này"));
    const revokeAllBtn = sessionsView.find(
      (n) => n.type === "button" && n.text() === "Đăng xuất khỏi mọi nơi",
    );
    assert.ok(revokeAllBtn);
    revokeAllBtn.props.onClick();
    await sessionsView.flush();
    assert.match(sessionsView.text(), /Người này phải đăng nhập lại\./u);
    assert.ok(
      sessionsView.find(
        (n) => n.type === "button" && n.text() === "Đăng xuất khỏi mọi nơi",
      ),
    );
  } finally {
    sessionsView.unmount();
    liveSession.clear();
    sessionServer.closeAllConnections();
    await new Promise((resolve) => sessionServer.close(resolve));
  }

  const signedInAt = "2026-12-20T08:00:00Z";
  const signedOutAt = "2026-12-19T14:30:00Z";
  const fourStatusRows = [
    {
      user_id: "00000000-0000-4000-8000-000000000013",
      login_name: "admin.linh",
      display_name: "Phạm Thùy Linh",
      role: "admin",
      active: true,
      revision: 1,
      signed_in: true,
      last_sign_in_at: signedInAt,
    },
    {
      user_id: "00000000-0000-4000-8000-000000000021",
      login_name: "minh.tran",
      display_name: "Trần Minh",
      role: "recruiter",
      active: true,
      revision: 2,
      signed_in: false,
      last_sign_in_at: signedOutAt,
    },
    {
      user_id: "00000000-0000-4000-8000-000000000022",
      login_name: "hoa.le",
      display_name: "Lê Hoa",
      role: "recruiter",
      active: true,
      revision: 1,
      signed_in: false,
      last_sign_in_at: null,
    },
    {
      user_id: "00000000-0000-4000-8000-000000000023",
      login_name: "cuong.pham",
      display_name: "Phạm Cường",
      role: "recruiter",
      active: false,
      revision: 3,
      signed_in: false,
      last_sign_in_at: signedOutAt,
    },
  ];
  const tableHtml = render(
    h(StaffAccountsCard, {
      access: sampleAccess,
      rows: fourStatusRows,
      ownId: sampleAccess.identity.user_id,
      more: false,
      reading: false,
      locked: false,
      blocked: false,
      stale: false,
      success: "",
      error: "",
      pendingCommand: null,
      onCreate: noop,
      onEdit: noop,
      onOpenSessions: noop,
      onOpenReset: noop,
      onRetryCommand: noop,
      onReload: noop,
      onLoadMore: noop,
    }),
  );
  assert.equal(tableHtml.includes("Đang hoạt động"), false);
  assert.ok(tableHtml.includes('data-variant="success"'));
  assert.ok(tableHtml.includes("Đang đăng nhập"));
  assert.ok(tableHtml.includes(`Từ ${formatTimestamp(signedInAt)}`));
  assert.ok(tableHtml.includes("Đã đăng xuất"));
  assert.ok(tableHtml.includes(`Lần gần nhất ${formatTimestamp(signedOutAt)}`));
  assert.ok(tableHtml.includes("Chưa đăng nhập"));
  assert.ok(tableHtml.includes("Không có lần nào trong 7 ngày qua"));
  assert.ok(tableHtml.includes('data-variant="destructive"'));
  assert.ok(tableHtml.includes("Đã vô hiệu hóa"));
  assert.equal(
    tableHtml.match(
      /<small class="mt-1 block text-xs text-muted-foreground">/gu,
    )?.length,
    3,
  );
  assertNoVietnameseInFontMono(tableHtml, "StaffAccountsCard");
});

test("Support and Announcements views and dialogs preserve data-cv-screen, responsive mobile layout, states, and ARIA", () => {
  const sampleMsg = {
    id: "m-1",
    seq: 1,
    author_id: "u-staff",
    author_login_name: "recruiter.one",
    author_side: "staff",
    body: "Nhờ quản trị viên kiểm tra hồ sơ giúp.",
    created_at: "2026-12-15T09:00:00Z",
    reference: {
      state: "visible",
      application_id: "app-1",
      candidate_id: "cand-1",
      candidate_name: "Trần Văn An",
      position_title: "Kỹ sư Kiểm thử",
    },
  };
  const sampleThread = {
    staff_user_id: "u-staff",
    login_name: "recruiter.one",
    active: true,
    created_at: "2026-12-15T08:00:00Z",
    last_seq: 1,
    last_message_at: "2026-12-15T09:00:00Z",
    last_message_preview: "Nhờ quản trị viên kiểm tra hồ sơ giúp.",
    last_message_side: "staff",
    read_seq: 0,
    unread: 1,
  };

  for (const accessState of ["loading", "denied", "error"]) {
    const stateHtml = render(
      h(SupportWorkspaceView, {
        accessState,
        canManage: false,
        canWrite: false,
        canPickNewStaff: false,
        viewerUserId: "u-staff",
        activeThreadId: null,
        activePartnerLoginName: null,
        activeThreadStatus: "active",
        blocked: false,
        threads: { status: "idle", items: [] },
        messages: {
          status: "idle",
          error: "",
          items: [],
          hasMore: false,
          loadingMore: false,
          hasNewBelow: false,
          announcement: "",
        },
        composer: { draft: "", sending: false, error: "" },
        actions: { onRetryAccess: noop },
      }),
    );
    assert.ok(stateHtml.includes('data-cv-screen=""'));
  }

  const adminChatHtml = render(
    h(SupportWorkspaceView, {
      accessState: "ready",
      canManage: true,
      canWrite: true,
      canPickNewStaff: true,
      viewerUserId: "u-admin",
      activeThreadId: "u-staff",
      activePartnerLoginName: "recruiter.one",
      activeThreadStatus: "active",
      blocked: false,
      mobileShowList: false,
      threads: { status: "ready", items: [sampleThread] },
      messages: {
        status: "ready",
        error: "",
        items: [sampleMsg],
        hasMore: true,
        loadingMore: false,
        hasNewBelow: true,
        announcement: "",
      },
      composer: { draft: "", sending: false, error: "" },
      actions: {
        onBackToThreads: noop,
        onOpenNewChat: noop,
        onLoadOlder: noop,
        onRequestDelete: noop,
        onJumpToLatest: noop,
      },
    }),
  );
  assert.ok(adminChatHtml.includes('data-cv-screen=""'));
  assert.ok(adminChatHtml.includes('aria-current="true"'));
  assert.ok(adminChatHtml.includes("cv-selected-25d"));
  assert.ok(adminChatHtml.includes("Quay lại"));
  assert.ok(adminChatHtml.includes("Nhắn cho nhân viên"));
  assert.ok(adminChatHtml.includes("Xem tin cũ hơn"));
  assert.ok(adminChatHtml.includes("Có tin mới"));
  assert.ok(adminChatHtml.includes("Hồ sơ: Trần Văn An · Kỹ sư Kiểm thử"));
  assertNoVietnameseInFontMono(adminChatHtml, "SupportWorkspaceView admin");

  const { SupportDeleteDialog, SupportPickerDialog } = loadTsxModule(
    "apps/desktop/src/support/dialogs.tsx",
  );
  let escapeBlocked = false;
  const delView = mount(SupportDeleteDialog, {
    target: sampleMsg,
    deleting: true,
    error: "",
    onCancel: noop,
    onConfirm: noop,
    onCloseAutoFocus: noop,
  });
  try {
    const dialog = delView.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    assert.equal(dialog.props["data-cv-screen"], "");
    dialog.props.onEscapeKeyDown({
      preventDefault() {
        escapeBlocked = true;
      },
    });
    assert.equal(escapeBlocked, true);
  } finally {
    delView.unmount();
  }

  const pickerView = mount(SupportPickerDialog, {
    open: true,
    status: "ready",
    withoutThread: [
      {
        user_id: "u-new",
        login_name: "recruiter.two",
        role: "recruiter",
        active: true,
        revision: 1,
      },
    ],
    withThread: [],
    onRetry: noop,
    onPick: noop,
    onClose: noop,
    onCloseAutoFocus: noop,
  });
  try {
    const dialog = pickerView.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    assert.equal(dialog.props["data-cv-screen"], "");
    assert.ok(pickerView.text().includes("Chưa có cuộc trò chuyện"));
    assert.ok(pickerView.text().includes("recruiter.two"));
  } finally {
    pickerView.unmount();
  }

  const sampleAnnouncement = {
    id: "ann-1",
    title: "Thông báo cập nhật quy trình",
    body: "Vui lòng đọc kỹ và xác nhận.",
    author_id: "u-admin",
    author_login_name: "admin.linh",
    created_at: "2026-12-15T09:00:00Z",
    archived_at: null,
    read_at: null,
    read_count: 1,
    recipient_count: 4,
  };
  const annHtml = render(
    h(AnnouncementsWorkspaceView, {
      accessState: "ready",
      canManage: true,
      includeArchived: false,
      blocked: false,
      listState: "ready",
      listError: "",
      items: [sampleAnnouncement],
      hasMore: true,
      loadingMore: false,
      markingId: null,
      compose: { title: "", body: "", submitting: false, error: "" },
      actions: { onRefresh: noop, onLoadMore: noop },
    }),
  );
  assert.ok(annHtml.includes('data-cv-screen=""'));
  assert.ok(annHtml.includes("Đăng thông báo mới"));
  assert.ok(annHtml.includes("Hiện thông báo đã lưu trữ"));
  assert.ok(annHtml.includes("Chưa đọc"));
  assert.ok(annHtml.includes("1/4 người đã đọc"));
  assert.ok(annHtml.includes("Xem ai đã đọc"));
  assert.ok(annHtml.includes("Lưu trữ"));
  assert.ok(annHtml.includes("Xóa vĩnh viễn"));
  assertNoVietnameseInFontMono(annHtml, "AnnouncementsWorkspaceView");

  const { AnnouncementReceiptsDialog, AnnouncementConfirmDialog } =
    loadTsxModule("apps/desktop/src/announcements/dialogs.tsx");
  const receiptsView = mount(AnnouncementReceiptsDialog, {
    target: sampleAnnouncement,
    status: "ready",
    items: [
      {
        user_id: "u-1",
        login_name: "recruiter.one",
        role: "recruiter",
        read_at: "2026-12-15T10:00:00Z",
      },
    ],
    onRetry: noop,
    onClose: noop,
    onCloseAutoFocus: noop,
  });
  try {
    const dialog = receiptsView.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    assert.equal(dialog.props["data-cv-screen"], "");
    assert.ok(receiptsView.text().includes("recruiter.one"));
  } finally {
    receiptsView.unmount();
  }

  const confirmView = mount(AnnouncementConfirmDialog, {
    dialog: {
      kind: "delete",
      target: sampleAnnouncement,
      pending: true,
      error: "",
    },
    blocked: false,
    onCancel: noop,
    onConfirm: noop,
    onCloseAutoFocus: noop,
  });
  try {
    const dialog = confirmView.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    assert.equal(dialog.props["data-cv-screen"], "");
    let confirmEscaped = false;
    dialog.props.onEscapeKeyDown({
      preventDefault() {
        confirmEscaped = true;
      },
    });
    assert.equal(confirmEscaped, true);
  } finally {
    confirmView.unmount();
  }
});

function wave4bFiles() {
  const files = [];
  for (const dir of ["settings", "accounts", "support", "announcements"]) {
    const absDir = path.join(ROOT, "apps/desktop/src", dir);
    for (const entry of readdirSync(absDir)) {
      if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
        files.push(path.join(absDir, entry));
      }
    }
  }
  return files;
}

const hasAttr = (openingEl, name) =>
  openingEl.attributes.properties.some(
    (prop) =>
      ts.isJsxAttribute(prop) &&
      ts.isIdentifier(prop.name) &&
      prop.name.text === name,
  );

test("Wave 4b AST invariants: <= 700 lines, portals, focus return, no legacy CSS/imports/sketch", () => {
  const PORTALS = new Set([
    "DialogContent",
    "SelectContent",
    "PopoverContent",
    "TooltipContent",
  ]);
  const LEGACY_CLASSES =
    /\b(?:cv-dialog|cv-dialog-actions|cv-muted|cv-field|staff-accounts|staff-account-dialog|paper-panel|settings-form|work-heading|signin-scene|password-changed-banner|support-workspace|announcements-workspace)\b/u;
  const dialogsChecked = new Set();
  const selectsChecked = new Set();

  for (const filePath of wave4bFiles()) {
    const rel = path.relative(ROOT, filePath).replaceAll("\\", "/");
    const source = readFileSync(filePath, "utf8");
    const lines = source.split("\n").length;
    if (filePath.endsWith(".tsx")) {
      assert.ok(lines <= 700, `${rel} exceeds 700 lines (${String(lines)})`);
      assert.equal(
        LEGACY_CLASSES.test(source),
        false,
        `${rel} must not use legacy CSS classes`,
      );
    }
    assert.equal(/sketch/iu.test(source), false, `${rel} mentions "sketch"`);

    const sf = ts.createSourceFile(
      filePath,
      source,
      ts.ScriptTarget.Latest,
      true,
      filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );

    const visit = (node) => {
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        const mod = node.moduleSpecifier.text;
        assert.equal(
          mod.startsWith("@cv/ui/reference/components/ui/"),
          false,
          `${rel} must not import legacy reference UI primitive ${mod}`,
        );
        assert.notEqual(
          mod,
          "./style.css",
          `${rel} must not import legacy ./style.css`,
        );
        if (
          mod === "@cv/ui" &&
          node.importClause?.namedBindings &&
          ts.isNamedImports(node.importClause.namedBindings)
        ) {
          for (const spec of node.importClause.namedBindings.elements) {
            assert.notEqual(
              (spec.propertyName ?? spec.name).text,
              "StateNotice",
              `${rel} must import UiStateNotice, not legacy StateNotice`,
            );
          }
        }
      }

      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(sf);
        if (PORTALS.has(tag)) {
          assert.ok(
            hasAttr(node, "data-cv-screen"),
            `${rel}: <${tag}> must carry data-cv-screen`,
          );
          if (tag === "DialogContent") {
            assert.ok(
              hasAttr(node, "onCloseAutoFocus"),
              `${rel}: <DialogContent> must define onCloseAutoFocus`,
            );
            dialogsChecked.add(rel);
          }
          if (tag === "SelectContent") {
            selectsChecked.add(rel);
          }
        }
        if (tag === "main") {
          assert.equal(
            hasAttr(node, "data-cv-screen"),
            false,
            `${rel}: <main> must never carry data-cv-screen`,
          );
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  for (const dialogFile of [
    "apps/desktop/src/accounts/dialog.tsx",
    "apps/desktop/src/support/dialogs.tsx",
    "apps/desktop/src/announcements/dialogs.tsx",
  ]) {
    assert.ok(
      dialogsChecked.has(dialogFile),
      `Missing DialogContent check: ${dialogFile}`,
    );
  }
  assert.ok(
    selectsChecked.has("apps/desktop/src/accounts/editor-dialog.tsx"),
    "Missing SelectContent check in accounts/editor-dialog.tsx",
  );

  const mainSource = readFileSync(
    path.join(ROOT, "apps/desktop/src/main.tsx"),
    "utf8",
  );
  assert.equal(
    mainSource.includes("@cv/ui/reference/components/ui/"),
    false,
    "main.tsx must not import legacy reference UI primitives",
  );
  assert.equal(
    mainSource.includes("password-changed-banner"),
    false,
    "main.tsx must not use legacy password-changed-banner class",
  );

  const firstRunModelsSource = readFileSync(
    path.join(ROOT, "apps/desktop/src/companies/first-run-models.tsx"),
    "utf8",
  );
  assert.equal(
    firstRunModelsSource.includes("data-cv-legacy"),
    false,
    "first-run-models.tsx must not wrap migrated ModelsPanel in data-cv-legacy",
  );
});

test("FirstRunSetup enforces login format and 64-char limit", async () => {
  const { FirstRunSetup } = loadTsxModule(
    "apps/desktop/src/companies/setup.tsx",
  );
  const { SETUP_MESSAGES } = loadTsxModule(
    "apps/desktop/src/companies/access.ts",
  );
  assert.match(SETUP_MESSAGES.INPUT_INVALID, /1–64 ký tự/u);
  assert.match(SETUP_MESSAGES.INPUT_INVALID, /chữ thường không dấu/u);

  const view = mount(FirstRunSetup, {
    access: { setup: async () => true },
    snapshot: { state: "setup", message: "", pending: false },
  });
  try {
    const initialInputs = view.findAll((n) => n.type === "input");
    assert.equal(initialInputs.length, 4);
    assert.equal(initialInputs[1].props.value, "quantri");
    assert.equal(initialInputs[1].props.maxLength, 64);
    assert.ok(
      view
        .text()
        .includes("Dùng để đăng nhập những lần sau. Viết liền, không dấu."),
    );
    assert.equal(
      view
        .text()
        .includes(
          "Tên đăng nhập 1–64 ký tự, chỉ dùng chữ thường không dấu, số, . _ - và bắt đầu bằng chữ hoặc số.",
        ),
      false,
    );

    initialInputs[0].props.onChange({ target: { value: "Cơ quan thử" } });
    initialInputs[2].props.onChange({
      target: { value: "mật-khẩu-đủ-dài-15-ký-tự" },
    });
    initialInputs[3].props.onChange({
      target: { value: "mật-khẩu-đủ-dài-15-ký-tự" },
    });
    await view.flush();
    view.find((n) => n.props.role === "checkbox").props.onClick();
    await view.flush();

    for (const bad of ["_quantri", ".admin", "-admin", "a".repeat(65)]) {
      const loginInput = view.findAll((n) => n.type === "input")[1];
      loginInput.props.onChange({ target: { value: bad } });
      await view.flush();
      const submit = view.find(
        (n) => n.type === "button" && n.props.type === "submit",
      );
      assert.equal(submit.props.disabled, true, `submit disabled for ${bad}`);
      assert.match(view.text(), /tên đăng nhập hợp lệ/u);
      view.findAll((n) => n.type === "input")[1].props.onBlur();
      await view.flush();
      assert.match(
        view.text(),
        /Tên đăng nhập 1–64 ký tự, chỉ dùng chữ thường không dấu, số, \. _ - và bắt đầu bằng chữ hoặc số\./u,
      );
      assert.equal(
        view.findAll((n) => n.type === "input")[1].props["aria-invalid"],
        true,
        `aria-invalid true after blur for ${bad}`,
      );
    }

    for (const good of ["quantri", "0admin", "a.b_c-1", "a".repeat(64)]) {
      const loginInput = view.findAll((n) => n.type === "input")[1];
      loginInput.props.onChange({ target: { value: good } });
      await view.flush();
      const submit = view.find(
        (n) => n.type === "button" && n.props.type === "submit",
      );
      assert.equal(submit.props.disabled, false, `submit enabled for ${good}`);
      assert.equal(
        view.findAll((n) => n.type === "input")[1].props["aria-invalid"],
        false,
        `aria-invalid false for ${good}`,
      );
    }
  } finally {
    view.unmount();
  }
});

test("DefaultPoliciesPanel syncs live with policiesPending across standalone and server profiles", async () => {
  // Standalone SSR: hidden when policiesPending is false; error + "Thử lại" only when true.
  const pendingAccess = makeAccess({ policiesPending: true });
  const pendingHtml = render(
    h(DefaultPoliciesPanel, { access: pendingAccess }),
  );
  assert.ok(pendingHtml.includes("Chưa tạo được chính sách mặc định"));
  assert.ok(pendingHtml.includes("Thử lại"));
  assert.equal(pendingHtml.includes("5 nhóm chính sách"), false);
  const idleAccess = makeAccess({ policiesPending: false });
  const idleHtml = render(h(DefaultPoliciesPanel, { access: idleAccess }));
  assert.equal(idleHtml.includes("Chính sách riêng tư mặc định"), false);
  assert.equal(idleHtml.includes("Chưa tạo được chính sách mặc định"), false);

  const { DefaultPoliciesPanel: MountedDefaultPoliciesPanel } = loadTsxModule(
    "apps/desktop/src/companies/default-policies.tsx",
  );
  // Standalone mounted: stays hidden until policiesPending turns true, clears alert while retrying,
  // re-announces on failure, and shows the ready status when retry succeeds.
  const standaloneListeners = new Set();
  let resolveStandaloneEnsure = null;
  const standaloneAccess = {
    configuration: TEST_CONFIG,
    policiesPending: false,
    session: makeSession().session,
    subscribe(listener) {
      standaloneListeners.add(listener);
      return () => {
        standaloneListeners.delete(listener);
      };
    },
    notify() {
      for (const listener of [...standaloneListeners]) listener();
    },
    ensureDefaultPolicies() {
      return new Promise((resolve) => {
        resolveStandaloneEnsure = (ok) => {
          if (ok) {
            this.policiesPending = false;
            this.notify();
          }
          resolve(ok);
        };
      });
    },
  };
  const standaloneView = mount(MountedDefaultPoliciesPanel, {
    access: standaloneAccess,
  });
  try {
    assert.equal(standaloneView.tree().length, 0);
    standaloneAccess.policiesPending = true;
    standaloneAccess.notify();
    await standaloneView.flush();
    assert.ok(standaloneView.find((n) => n.props.role === "alert"));
    assert.equal(standaloneView.text().includes("5 nhóm chính sách"), false);
    const retryOnly = standaloneView.find(
      (n) => n.type === "button" && n.text() === "Thử lại",
    );
    assert.ok(retryOnly);

    // Failed retry hides the alert while running and brings it back after failure for screen readers.
    retryOnly.props.onClick();
    await standaloneView.flush();
    assert.equal(
      standaloneView.find((n) => n.props.role === "alert"),
      null,
    );
    resolveStandaloneEnsure(false);
    await standaloneView.waitFor(
      () => standaloneView.find((n) => n.props.role === "alert") !== null,
    );

    // Successful retry keeps the card mounted with the ready status instead of disappearing silently.
    standaloneView
      .find((n) => n.type === "button" && n.text() === "Thử lại")
      .props.onClick();
    await standaloneView.flush();
    resolveStandaloneEnsure(true);
    await standaloneView.waitFor(() =>
      standaloneView.text().includes("Chính sách mặc định đã sẵn sàng."),
    );
    assert.equal(
      standaloneView.find((n) => n.props.role === "alert"),
      null,
    );
    assert.equal(
      standaloneView.find((n) => n.props.role === "status")?.text(),
      "Chính sách mặc định đã sẵn sàng.",
    );
    assert.equal(standaloneView.text().includes("5 nhóm chính sách"), false);
  } finally {
    standaloneView.unmount();
  }

  // Non-standalone profile keeps the full 5-policy card unchanged.
  const listeners = new Set();
  let ensureResult = true;
  const { session } = makeSession();
  const liveAccess = {
    configuration: { ...TEST_CONFIG, profile: "development" },
    policiesPending: false,
    session,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify() {
      for (const listener of [...listeners]) listener();
    },
    async ensureDefaultPolicies() {
      return ensureResult;
    },
  };

  const readyText = "Chính sách mặc định đã sẵn sàng.";
  const view = mount(MountedDefaultPoliciesPanel, { access: liveAccess });
  try {
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );

    // Background failure while Settings is open shows the alert immediately.
    liveAccess.policiesPending = true;
    liveAccess.notify();
    await view.flush();
    const alertAfterFail = view.find((n) => n.props.role === "alert");
    assert.ok(alertAfterFail);
    assert.match(alertAfterFail.text(), /Chưa tạo được chính sách mặc định/u);

    // Clearing policiesPending removes the alert immediately.
    liveAccess.policiesPending = false;
    liveAccess.notify();
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );

    // A later background failure clears stale "done" status and shows the alert.
    const actionBtn = view.find(
      (n) => n.type === "button" && n.text() === "Tạo hoặc gia hạn chính sách",
    );
    assert.ok(actionBtn);
    actionBtn.props.onClick();
    await view.waitFor(() => view.text().includes(readyText));
    liveAccess.policiesPending = true;
    liveAccess.notify();
    await view.flush();
    assert.ok(view.find((n) => n.props.role === "alert"));
    assert.equal(view.text().includes(readyText), false);

    // A retry that fails keeps the alert and never says the policies are ready.
    ensureResult = false;
    const retryBtn = view.find(
      (n) => n.type === "button" && n.text() === "Tạo hoặc gia hạn chính sách",
    );
    assert.ok(retryBtn);
    retryBtn.props.onClick();
    await view.waitFor(
      () => view.find((n) => n.props.role === "alert") !== null,
    );
    assert.equal(view.text().includes(readyText), false);
  } finally {
    view.unmount();
  }
});

test("ModelsPanel ignores late listen and listenScan events after unmount", async () => {
  const { ModelsPanel: MountedModelsPanel } = loadTsxModule(
    "apps/desktop/src/settings/models-panel.tsx",
  );
  const { markFoundImport, withKnownDamage } = loadTsxModule(
    "apps/desktop/src/settings/models.ts",
  );

  const makeModel = (overrides = {}) => ({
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

  const makeStatus = (overrides = {}) => ({
    folder: "C:\\data\\models",
    device: null,
    busy: false,
    models: [
      makeModel({ role: "ai1", state: "missing" }),
      makeModel({
        role: "ai2",
        file: "d1-3B-Q8_0.gguf",
        bytes: 2_874_781_280,
        repo: "LiquidAI/d1-3B-GGUF",
        revision: "bb1e436e",
        license: "lfm1.0",
        state: "missing",
      }),
    ],
    ...overrides,
  });

  const resetModels = () => {
    withKnownDamage({ folder: "", device: null, models: [] }, true);
    markFoundImport(false);
  };

  // Scenario 1: mounted panel processes live progress/done events, then ignores late events after unmount.
  resetModels();
  const captured = new Map();
  let statusCalls = 0;
  let currentStatus = makeStatus({ busy: true, progress: null });
  const onStateCalls = [];

  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "models_status") {
          statusCalls += 1;
          return currentStatus;
        }
        return null;
      },
    },
    event: {
      listen: async (name, handler) => {
        // Retain the handler even after unlisten() to simulate a late IPC event already in flight.
        captured.set(name, handler);
        return () => {};
      },
    },
  };

  const view = mount(MountedModelsPanel, {
    onState: (next) => {
      onStateCalls.push(next);
    },
  });
  try {
    await view.waitFor(() => view.find((n) => n.type === "ul") !== null);
    assert.equal(statusCalls, 1);

    // While mounted, listen progress and done callbacks update the UI normally.
    captured.get("models-progress")({
      payload: { file: "Qwen3.5-4B-Q4_K_M.gguf", done: 1, total: 4 },
    });
    await view.waitFor(() => view.text().includes("25%"));
    assert.match(view.text(), /Đang nhận tệp Qwen3\.5-4B-Q4_K_M\.gguf…/u);

    currentStatus = makeStatus({ busy: false });
    captured.get("models-done")({
      payload: { ok: true, code: null, result: currentStatus },
    });
    await view.waitFor(() => view.text().includes("còn thiếu 2"));

    // While mounted, listenScan progress and done callbacks update the UI normally.
    const detailsToggle = view.find(
      (n) => n.type === "button" && n.text() === "Cách khác và chi tiết",
    );
    assert.ok(detailsToggle);
    detailsToggle.props.onClick();
    await view.flush();
    const scanBtn = view.find(
      (n) => n.type === "button" && n.text() === "Quét máy tìm mô hình",
    );
    assert.ok(scanBtn);
    scanBtn.props.onClick();
    await view.waitFor(() => view.text().includes("Đang quét các ổ đĩa…"));

    captured.get("models-scan-progress")({
      payload: { place: "D:\\", folders: 12, found: 0 },
    });
    await view.waitFor(() => view.text().includes("Đang quét ổ D:…"));

    captured.get("models-scan-done")({
      payload: { ok: true, code: null, result: { found: [], folders: 12 } },
    });
    await view.waitFor(() =>
      view.text().includes("Không thấy mô hình nào trên các ổ đĩa của máy."),
    );

    // Seed knownDamage so an unguarded late models-done with a newer modified_ns would clear it.
    withKnownDamage(
      makeStatus({
        models: [
          makeModel({
            role: "ai1",
            file: "a.gguf",
            state: "damaged",
            modified_ns: "100",
          }),
        ],
      }),
      true,
    );

    view.unmount();
    onStateCalls.length = 0;
    const statusCallsBefore = statusCalls;

    // Emit late events for all 4 listeners after unmount.
    captured.get("models-progress")({
      payload: { file: "late.gguf", done: 3, total: 4 },
    });
    captured.get("models-done")({
      payload: { ok: false, code: "MODEL_DOWNLOAD_FAILED", result: null },
    });

    let donePayloadRead = false;
    captured.get("models-done")({
      payload: {
        get ok() {
          donePayloadRead = true;
          return true;
        },
        get code() {
          donePayloadRead = true;
          return null;
        },
        get result() {
          donePayloadRead = true;
          return makeStatus({
            models: [
              makeModel({
                role: "ai1",
                file: "a.gguf",
                state: "ready",
                modified_ns: "200",
              }),
            ],
          });
        },
      },
    });

    captured.get("models-scan-progress")({
      payload: { place: "E:\\", folders: 5, found: 1 },
    });

    let scanDonePayloadRead = false;
    captured.get("models-scan-done")({
      payload: {
        get ok() {
          scanDonePayloadRead = true;
          return true;
        },
        get code() {
          scanDonePayloadRead = true;
          return null;
        },
        get result() {
          scanDonePayloadRead = true;
          return {
            found: [{ role: "ai1", path: "E:\\a.gguf" }],
            folders: 5,
          };
        },
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(statusCalls, statusCallsBefore);
    assert.equal(donePayloadRead, false);
    assert.equal(scanDonePayloadRead, false);
    assert.deepEqual(onStateCalls, []);
    assert.equal(
      withKnownDamage(
        makeStatus({
          models: [
            makeModel({
              role: "ai1",
              file: "a.gguf",
              state: "ready",
              modified_ns: "100",
            }),
          ],
        }),
        false,
      ).models[0].state,
      "damaged",
    );
  } finally {
    view.unmount();
    delete globalThis.__TAURI__;
    resetModels();
  }

  // Scenario 2: panel unmounts while event.listen promises are still pending.
  resetModels();
  const pendingListeners = [];
  const pendingCaptured = new Map();
  let pendingStatusCalls = 0;
  let unlistens = 0;
  const pendingStateCalls = [];

  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "models_status") {
          pendingStatusCalls += 1;
          return makeStatus();
        }
        return null;
      },
    },
    event: {
      listen: (name, handler) =>
        new Promise((resolve) => {
          pendingCaptured.set(name, handler);
          pendingListeners.push(() => {
            resolve(() => {
              unlistens += 1;
            });
          });
        }),
    },
  };

  const pendingView = mount(MountedModelsPanel, {
    onState: (next) => {
      pendingStateCalls.push(next);
    },
  });
  try {
    assert.equal(pendingCaptured.size, 4);
    pendingView.unmount();
    pendingStateCalls.length = 0;

    let earlyDoneRead = false;
    let earlyScanDoneRead = false;
    pendingCaptured.get("models-progress")({
      payload: { file: "a.gguf", done: 1, total: 2 },
    });
    pendingCaptured.get("models-done")({
      payload: { ok: false, code: "MODEL_DOWNLOAD_FAILED", result: null },
    });
    pendingCaptured.get("models-done")({
      payload: {
        get ok() {
          earlyDoneRead = true;
          return true;
        },
        get code() {
          earlyDoneRead = true;
          return null;
        },
        get result() {
          earlyDoneRead = true;
          return null;
        },
      },
    });
    pendingCaptured.get("models-scan-progress")({
      payload: { place: "D:\\", folders: 1, found: 0 },
    });
    pendingCaptured.get("models-scan-done")({
      payload: {
        get ok() {
          earlyScanDoneRead = true;
          return true;
        },
        get code() {
          earlyScanDoneRead = true;
          return null;
        },
        get result() {
          earlyScanDoneRead = true;
          return { found: [], folders: 1 };
        },
      },
    });

    for (const resolveListen of pendingListeners) resolveListen();
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(unlistens, 4);
    assert.equal(pendingStatusCalls, 0);
    assert.equal(earlyDoneRead, false);
    assert.equal(earlyScanDoneRead, false);
    assert.deepEqual(pendingStateCalls, []);
  } finally {
    pendingView.unmount();
    delete globalThis.__TAURI__;
    resetModels();
  }
});

test("N2: CompanyLogin simplifies standalone mode while keeping workspace block on server-connected profiles", () => {
  const { CompanyLogin } = loadTsxModule(
    "apps/desktop/src/companies/login.tsx",
  );
  const baseSnapshot = {
    state: "login",
    message: "",
    pending: false,
  };

  // Standalone mode: hides "Không gian làm việc", bullets, shield box, and aria-describedby.
  const standaloneView = mount(CompanyLogin, {
    access: {
      configuration: TEST_CONFIG,
      login: async () => true,
      recheck: async () => false,
    },
    snapshot: baseSnapshot,
  });
  try {
    const text = standaloneView.text();
    assert.ok(text.includes("Hồ sơ được lưu trên máy này."));
    assert.ok(text.includes("Nhập tên đăng nhập và mật khẩu của bạn."));
    assert.ok(
      text.includes(
        "Quên mật khẩu? Nhờ quản trị viên đặt lại trong Cài đặt > Tài khoản nhân viên.",
      ),
    );
    assert.equal(text.includes("Không gian làm việc"), false);
    assert.equal(
      standaloneView.find((n) => n.type === "ul"),
      null,
    );
    const loginInput = standaloneView.findAll((n) => n.type === "input")[0];
    assert.equal(loginInput?.props["aria-describedby"], undefined);
  } finally {
    standaloneView.unmount();
  }

  // Server-connected profile keeps workspace block, list, and notice box.
  const devView = mount(CompanyLogin, {
    access: {
      configuration: {
        ...TEST_CONFIG,
        profile: "development",
        execution_mode: "connected",
      },
      login: async () => true,
      recheck: async () => false,
    },
    snapshot: baseSnapshot,
  });
  try {
    const text = devView.text();
    assert.ok(text.includes("Không gian làm việc"));
    assert.ok(devView.find((n) => n.type === "ul"));
    assert.equal(text.includes("Quên mật khẩu?"), false);
    const loginInput = devView.findAll((n) => n.type === "input")[0];
    assert.ok(loginInput?.props["aria-describedby"]);
  } finally {
    devView.unmount();
  }
});

test("N4: SettingsSection folds ready models and backup while keeping panels mounted to auto-open on events or stale backups", async () => {
  const { SettingsSection: MountedSettings } = loadTsxModule(
    "apps/desktop/src/settings/shell-settings.tsx",
  );
  const baseAccess = makeAccess();
  const adminAccess = { ...baseAccess, session: undefined };
  const handlers = new Map();
  let backupList = [
    {
      folder: "E:\\Sao lưu\\cv-backup-recent",
      created: new Date().toISOString(),
      present: true,
      reachable: true,
      root: "E:\\",
    },
  ];
  const readyModels = {
    folder: "C:\\data\\models",
    device: null,
    busy: false,
    progress: null,
    last: null,
    models: [
      {
        role: "ai1",
        file: "Qwen3.5-4B-Q4_K_M.gguf",
        bytes: 2_740_937_888,
        repo: "unsloth/Qwen3.5-4B-GGUF",
        revision: "e87f1764",
        license: "Apache-2.0",
        state: "ready",
        partial_bytes: 0,
      },
      {
        role: "ai2",
        file: "d1-3B-Q8_0.gguf",
        bytes: 2_874_781_280,
        repo: "LiquidAI/d1-3B-GGUF",
        revision: "bb1e436e",
        license: "lfm1.0",
        state: "ready",
        partial_bytes: 0,
      },
    ],
  };
  const updateStatus = {
    current: "0.1.2",
    automatic: true,
    update: {
      phase: "none",
      version: null,
      done: null,
      total: null,
      code: null,
    },
  };

  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "models_status") return readyModels;
        if (command === "backup_status") {
          return {
            backups: backupList,
            busy: false,
            progress: null,
            last: null,
            checking: null,
            inspection: null,
          };
        }
        if (command === "update_status") return updateStatus;
        return null;
      },
    },
    event: {
      listen: async (name, handler) => {
        handlers.set(name, handler);
        return () => {
          handlers.delete(name);
        };
      },
    },
  };

  const view = mount(MountedSettings, {
    access: adminAccess,
    configuration: TEST_CONFIG,
    snapshot: adminAccess.snapshot(),
    shellAccessValue: null,
    role: "Quản trị viên",
    sessionId: adminAccess.snapshot().identity.session_id,
    passwordDialogOpen: false,
    onOpenPasswordDialog: noop,
    onClosePasswordDialog: noop,
    onPasswordChanged: noop,
  });
  try {
    const foldButton = (prefix) =>
      view.find((n) => n.type === "button" && n.text().includes(prefix));

    await view.waitFor(() => foldButton("AI: đã cài") !== null);
    await view.waitFor(() => foldButton("Sao lưu: lần gần nhất") !== null);
    await view.waitFor(() => view.text().includes("Cập nhật phần mềm"));

    // Order: account card -> models -> backup -> updates.
    const fullText = view.text();
    assert.ok(
      fullText.indexOf("Tài khoản của bạn") < fullText.indexOf("AI: đã cài") &&
        fullText.indexOf("AI: đã cài") <
          fullText.indexOf("Sao lưu: lần gần nhất") &&
        fullText.indexOf("Sao lưu: lần gần nhất") <
          fullText.indexOf("Cập nhật phần mềm"),
    );

    // Both rows start closed while keeping their panels mounted (hidden) with live listeners.
    assert.equal(foldButton("AI: đã cài").props["aria-expanded"], false);
    assert.equal(
      foldButton("Sao lưu: lần gần nhất").props["aria-expanded"],
      false,
    );
    assert.match(
      foldButton("Sao lưu: lần gần nhất").text(),
      /^Sao lưu: lần gần nhất \d{2}\/\d{2}\/\d{4}$/u,
    );
    assert.ok(handlers.has("models-done"));
    assert.ok(handlers.has("backup-done"));

    const modelsContainer = view.find(
      (n) =>
        n.type === "div" &&
        n.props.id === foldButton("AI: đã cài").props["aria-controls"],
    );
    assert.equal(modelsContainer?.props.hidden, true);
    const backupContainer = view.find(
      (n) =>
        n.type === "div" &&
        n.props.id ===
          foldButton("Sao lưu: lần gần nhất").props["aria-controls"],
    );
    assert.equal(backupContainer?.props.hidden, true);

    // A background backup-done event reaches the mounted BackupPanel and opens the row automatically.
    handlers.get("backup-done")({
      payload: {
        run: 99,
        ok: false,
        code: "BACKUP_NO_ROOM",
        result: null,
      },
    });
    await view.waitFor(
      () => foldButton("Sao lưu: lần gần nhất").props["aria-expanded"] === true,
    );

    // A background models-done event reaches the mounted ModelsPanel and opens the row automatically.
    handlers.get("models-done")({
      payload: {
        run: 100,
        ok: false,
        code: "MODEL_DOWNLOAD_FAILED",
        result: null,
      },
    });
    await view.waitFor(
      () => foldButton("AI: đã cài").props["aria-expanded"] === true,
    );
  } finally {
    view.unmount();
    delete globalThis.__TAURI__;
  }

  // Stale >30-day backup opens the backup fold by itself on load.
  backupList = [
    {
      folder: "E:\\Sao lưu cũ\\cv-backup-20250101-080000",
      created: "2025-01-01T08:00:00Z",
      present: false,
      reachable: false,
      root: "E:\\",
    },
  ];
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "models_status") return readyModels;
        if (command === "backup_status") {
          return {
            backups: backupList,
            busy: false,
            progress: null,
            last: null,
            checking: null,
            inspection: null,
          };
        }
        if (command === "update_status") return updateStatus;
        return null;
      },
    },
    event: { listen: async () => noop },
  };
  const staleView = mount(MountedSettings, {
    access: adminAccess,
    configuration: TEST_CONFIG,
    snapshot: adminAccess.snapshot(),
    shellAccessValue: null,
    role: "Quản trị viên",
    sessionId: adminAccess.snapshot().identity.session_id,
    passwordDialogOpen: false,
    onOpenPasswordDialog: noop,
    onClosePasswordDialog: noop,
    onPasswordChanged: noop,
  });
  try {
    await staleView.waitFor(
      () =>
        staleView.find(
          (n) =>
            n.type === "button" && n.text().includes("Sao lưu: lần gần nhất"),
        )?.props["aria-expanded"] === true,
    );
  } finally {
    staleView.unmount();
    delete globalThis.__TAURI__;
  }

  // Starting a backup, folding the row while it runs, and failing via backup-done re-opens the row with the error.
  const runHandlers = new Map();
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "models_status") return readyModels;
        if (command === "backup_status") {
          return {
            backups: [
              {
                folder: "E:\\Sao lưu\\cv-backup-recent",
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
        if (command === "backup_create") return null;
        if (command === "update_status") return updateStatus;
        return null;
      },
    },
    event: {
      listen: async (name, handler) => {
        runHandlers.set(name, handler);
        return () => {
          runHandlers.delete(name);
        };
      },
    },
  };
  const runningView = mount(MountedSettings, {
    access: adminAccess,
    configuration: TEST_CONFIG,
    snapshot: adminAccess.snapshot(),
    shellAccessValue: null,
    role: "Quản trị viên",
    sessionId: adminAccess.snapshot().identity.session_id,
    passwordDialogOpen: false,
    onOpenPasswordDialog: noop,
    onClosePasswordDialog: noop,
    onPasswordChanged: noop,
  });
  try {
    const backupFold = () =>
      runningView.find(
        (n) =>
          n.type === "button" && n.text().includes("Sao lưu: lần gần nhất"),
      );
    await runningView.waitFor(() => backupFold() !== null);
    // Open the row and start a backup.
    backupFold().props.onClick();
    await runningView.flush();
    assert.equal(backupFold().props["aria-expanded"], true);
    runningView
      .find((n) => n.type === "button" && n.text() === "Sao lưu ngay")
      .props.onClick();
    await runningView.waitFor(
      () =>
        runningView.find((n) => n.type === "button" && n.text() === "Dừng") !==
        null,
    );
    // Fold the row while the backup is running.
    backupFold().props.onClick();
    await runningView.flush();
    assert.equal(backupFold().props["aria-expanded"], false);
    const panelContainer = () =>
      runningView.find(
        (n) =>
          n.type === "div" &&
          n.props.id === backupFold().props["aria-controls"],
      );
    assert.equal(panelContainer()?.props.hidden, true);

    // Emit backup-done with ok:false -> row must re-open and reveal the error message.
    runHandlers.get("backup-done")({
      payload: {
        run: 101,
        ok: false,
        code: "BACKUP_NO_ROOM",
        result: null,
      },
    });
    await runningView.waitFor(
      () => backupFold().props["aria-expanded"] === true,
    );
    assert.equal(panelContainer()?.props.hidden, false);
    assert.ok(
      runningView.text().includes("Ổ đĩa đích không đủ chỗ trống để sao lưu."),
    );
  } finally {
    runningView.unmount();
    delete globalThis.__TAURI__;
  }

  // Backup row stays "Sao lưu và khôi phục" while status is pending or fails, and says "chưa có bản nào" only after an empty status succeeds.
  let resolvePendingStatus;
  let rejectPendingStatus;
  let markBackupRequested;
  let backupRequested = new Promise((resolve) => {
    markBackupRequested = resolve;
  });
  globalThis.__TAURI__ = {
    core: {
      invoke: async (command) => {
        if (command === "models_status") return readyModels;
        if (command === "backup_status") {
          markBackupRequested();
          return new Promise((resolve, reject) => {
            resolvePendingStatus = resolve;
            rejectPendingStatus = reject;
          });
        }
        if (command === "update_status") return updateStatus;
        return null;
      },
    },
    event: { listen: async () => noop },
  };
  const loadingBackupView = mount(MountedSettings, {
    access: adminAccess,
    configuration: TEST_CONFIG,
    snapshot: adminAccess.snapshot(),
    shellAccessValue: null,
    role: "Quản trị viên",
    sessionId: adminAccess.snapshot().identity.session_id,
    passwordDialogOpen: false,
    onOpenPasswordDialog: noop,
    onClosePasswordDialog: noop,
    onPasswordChanged: noop,
  });
  try {
    await backupRequested;
    await loadingBackupView.flush();
    const foldBtn = () =>
      loadingBackupView.find(
        (n) =>
          n.type === "button" && n.props["aria-controls"]?.endsWith("-backup"),
      );
    assert.equal(foldBtn()?.text(), "Sao lưu và khôi phục");
    assert.equal(
      loadingBackupView.text().includes("Sao lưu: chưa có bản nào"),
      false,
    );

    // After backup_status succeeds with no backups, the label shows "Sao lưu: chưa có bản nào".
    resolvePendingStatus({
      backups: [],
      busy: false,
      progress: null,
      last: null,
      checking: null,
      inspection: null,
    });
    await loadingBackupView.waitFor(
      () => foldBtn()?.text() === "Sao lưu: chưa có bản nào",
    );
  } finally {
    loadingBackupView.unmount();
  }

  backupRequested = new Promise((resolve) => {
    markBackupRequested = resolve;
  });
  const failedBackupView = mount(MountedSettings, {
    access: adminAccess,
    configuration: TEST_CONFIG,
    snapshot: adminAccess.snapshot(),
    shellAccessValue: null,
    role: "Quản trị viên",
    sessionId: adminAccess.snapshot().identity.session_id,
    passwordDialogOpen: false,
    onOpenPasswordDialog: noop,
    onClosePasswordDialog: noop,
    onPasswordChanged: noop,
  });
  try {
    await backupRequested;
    await failedBackupView.flush();
    const foldBtn = () =>
      failedBackupView.find(
        (n) =>
          n.type === "button" && n.props["aria-controls"]?.endsWith("-backup"),
      );
    rejectPendingStatus("BACKUP_UNAVAILABLE");
    await failedBackupView.waitFor(
      () => foldBtn()?.props["aria-expanded"] === true,
    );
    assert.equal(foldBtn()?.text(), "Sao lưu và khôi phục");
    assert.equal(
      failedBackupView.text().includes("Sao lưu: chưa có bản nào"),
      false,
    );
  } finally {
    failedBackupView.unmount();
    delete globalThis.__TAURI__;
  }
});
