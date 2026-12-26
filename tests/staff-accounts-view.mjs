// How the staff account screen words names, new passwords and sessions (0062), and what its
// commands send: the request bodies, the outcome of an answer, the key kept for a retry.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import test from "node:test";
import ts from "typescript";
import { MemorySessionState } from "../packages/api-client/src/session.ts";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

// Node test-only extension resolution for the application's extensionless imports.
registerHooks({
  load(url, context, next) {
    if (url.endsWith(".ts") && !url.includes("/node_modules/"))
      return {
        format: "module",
        shortCircuit: true,
        source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
          compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.ESNext,
          },
        }).outputText,
      };
    return next(url, context);
  },
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (
        error.code === "ERR_MODULE_NOT_FOUND" &&
        specifier.startsWith(".") &&
        !/\.[cm]?[jt]sx?$/u.test(specifier)
      )
        return next(specifier + ".ts", context);
      throw error;
    }
  },
});
const {
  DISPLAY_NAME_PROBLEM,
  REVOKE_ALL_UNCERTAIN,
  displayNameDraft,
  endReasonLabel,
  passwordProblem,
  resetDoneText,
  resetWarnings,
  revocable,
  revokeOneText,
  revokedText,
  sessionStateLabel,
  sessionsReadProblem,
  staffLabel,
  staffRefusalText,
  staffStatus,
} = await import("../apps/desktop/src/accounts/view.ts");
const { formatTimestamp } = await import("../apps/desktop/src/format.ts");
const { AccountCommands, subscribeAuthorityScope } =
  await import("../apps/desktop/src/accounts/commands.ts");

const limits = { password_min_characters: 15, password_max_characters: 128 };

test("a person is shown by their display name, else their login name", () => {
  assert.equal(staffLabel({ login_name: "lan.nguyen" }), "lan.nguyen");
  assert.equal(
    staffLabel({ login_name: "lan.nguyen", display_name: null }),
    "lan.nguyen",
  );
  assert.equal(
    staffLabel({ login_name: "lan.nguyen", display_name: "  " }),
    "lan.nguyen",
  );
  assert.equal(
    staffLabel({ login_name: "lan.nguyen", display_name: " Nguyễn Lan " }),
    "Nguyễn Lan",
  );
});

test("staffStatus distinguishes disabled, signed in, signed out and never signed in", () => {
  const signedInAt = "2026-12-26T08:15:00Z";
  const signedOutAt = "2026-12-24T10:30:00Z";
  assert.deepEqual(
    staffStatus({
      active: false,
      signed_in: true,
      last_sign_in_at: signedInAt,
    }),
    { label: "Đã vô hiệu hóa", variant: "destructive", detail: null },
  );
  assert.deepEqual(
    staffStatus({
      active: false,
      signed_in: false,
      last_sign_in_at: null,
    }),
    { label: "Đã vô hiệu hóa", variant: "destructive", detail: null },
  );
  assert.deepEqual(
    staffStatus({
      active: true,
      signed_in: true,
      last_sign_in_at: signedInAt,
    }),
    {
      label: "Đang đăng nhập",
      variant: "success",
      detail: `Từ ${formatTimestamp(signedInAt)}`,
    },
  );
  assert.deepEqual(
    staffStatus({
      active: true,
      signed_in: false,
      last_sign_in_at: signedOutAt,
    }),
    {
      label: "Đã đăng xuất",
      variant: "secondary",
      detail: `Lần gần nhất ${formatTimestamp(signedOutAt)}`,
    },
  );
  assert.deepEqual(
    staffStatus({
      active: true,
      signed_in: false,
      last_sign_in_at: null,
    }),
    {
      label: "Chưa đăng nhập",
      variant: "secondary",
      detail: "Không có lần nào trong 7 ngày qua",
    },
  );
});

test("a display name is NFC, trimmed, one line and at most 80 characters", () => {
  const name = "Trần Thị Bé";
  assert.deepEqual(displayNameDraft(`  ${name.normalize("NFD")} `), {
    value: name,
    problem: null,
  });
  assert.deepEqual(displayNameDraft("   "), { value: null, problem: null });
  assert.deepEqual(displayNameDraft(""), { value: null, problem: null });
  // Eighty characters counted as people see them, not as UTF-16 units.
  assert.equal(displayNameDraft("😀".repeat(80)).problem, null);
  for (const bad of [
    "a".repeat(81),
    "Hai\ndòng",
    `Tên${String.fromCodePoint(0x202e)}đảo`,
    `Tên${String.fromCodePoint(0x2028)}dòng`,
    `Tên${String.fromCodePoint(0x200b)}x`,
    `Tên${String.fromCodePoint(0x07)}`,
    "Tên\ud800",
  ])
    assert.deepEqual(displayNameDraft(bad), {
      value: null,
      problem: DISPLAY_NAME_PROBLEM,
    });
});

test("a new password follows the policy and is typed twice", () => {
  const good = "SYNTHETIC mật khẩu đủ dài";
  assert.equal(passwordProblem(good, good, limits), null);
  assert.equal(
    passwordProblem("short", "short", limits),
    "Mật khẩu từ 15 đến 128 ký tự.",
  );
  assert.equal(
    passwordProblem("x".repeat(129), "x".repeat(129), limits),
    "Mật khẩu từ 15 đến 128 ký tự.",
  );
  assert.equal(
    passwordProblem(`${good}\ud800`, `${good}\ud800`, limits),
    "Mật khẩu từ 15 đến 128 ký tự.",
  );
  assert.equal(
    passwordProblem(good, `${good}x`, limits),
    "Hai mật khẩu chưa khớp.",
  );
  // Fifteen emoji are fifteen characters, as the server counts them.
  const emoji = "😀".repeat(15);
  assert.equal(passwordProblem(emoji, emoji, limits), null);
});

test("each session says what it is and why it ended", () => {
  const view = (state, end_reason = null, current = false) => ({
    state,
    end_reason,
    current,
  });
  assert.equal(
    sessionStateLabel(view("active", null, true)),
    "Lần đăng nhập bạn đang dùng",
  );
  assert.equal(sessionStateLabel(view("active")), "Đang mở");
  assert.equal(sessionStateLabel(view("expired")), "Đã hết hạn");
  assert.equal(
    sessionStateLabel(view("ended", "password_reset")),
    "Đã kết thúc · Đặt lại mật khẩu",
  );
  assert.equal(
    sessionStateLabel(view("ended", null)),
    "Đã kết thúc · Không ghi lý do",
  );
  assert.deepEqual(
    [
      "logout",
      "revoked",
      "password_reset",
      "password_change",
      "account_changed",
      "replaced",
      "restore",
    ].map(endReasonLabel),
    [
      "Đăng xuất",
      "Quản trị viên đăng xuất",
      "Đặt lại mật khẩu",
      "Đổi mật khẩu",
      "Đổi vai trò hoặc trạng thái",
      "Thay bằng lần đăng nhập mới",
      "Khôi phục bản sao lưu",
    ],
  );
  // Only another live session can be revoked here; one's own session ends by signing out.
  assert.equal(revocable(view("active")), true);
  assert.equal(revocable(view("active", null, true)), false);
  assert.equal(revocable(view("expired")), false);
  assert.equal(revocable(view("ended", "logout")), false);
});

test("results and refusals are worded for the administrator", () => {
  assert.equal(
    resetDoneText("Nguyễn Lan"),
    "Đã đặt lại mật khẩu và đăng xuất Nguyễn Lan.",
  );
  assert.equal(
    revokedText(2, "Nguyễn Lan"),
    "Đã đăng xuất 2 lần đăng nhập của Nguyễn Lan.",
  );
  assert.equal(
    revokedText(0, "Nguyễn Lan"),
    "Người này không có lần đăng nhập nào đang mở.",
  );
  assert.equal(
    staffRefusalText(403, "STAFF_SELF_ACCESS_DENIED", "reset"),
    "Không thể làm thao tác này với chính tài khoản của bạn.",
  );
  assert.equal(
    staffRefusalText(404, "STAFF_NOT_FOUND", "revoke"),
    "Không tìm thấy tài khoản này. Tải lại danh sách.",
  );
  assert.equal(
    staffRefusalText(409, "REVISION_CONFLICT", "reset"),
    "Tài khoản đã thay đổi. Tải lại danh sách rồi mở lại hộp thoại.",
  );
  assert.match(staffRefusalText(422, "PASSWORD_POLICY", "reset"), /quy định/u);
  assert.match(staffRefusalText(422, "INPUT_INVALID", "save"), /tên hiển thị/u);
  assert.match(
    staffRefusalText(422, "STAFF_INPUT_INVALID", "save"),
    /tên hiển thị/u,
  );
  // A create refused for its password is not blamed on the display name.
  const policy = staffRefusalText(422, "PASSWORD_POLICY", "save");
  assert.match(policy, /Mật khẩu/u);
  assert.doesNotMatch(policy, /tên hiển thị/u);
  assert.equal(staffRefusalText(422, "SOMETHING_ELSE", "save"), null);
  // The save keeps its own wording for a revision conflict; others fall through.
  assert.equal(staffRefusalText(409, "REVISION_CONFLICT", "save"), null);
  assert.equal(staffRefusalText(403, "ACCESS_DENIED", "revoke"), null);
});

test("a session list that cannot be read says why", () => {
  assert.equal(
    sessionsReadProblem(404, "STAFF_NOT_FOUND"),
    "Không tìm thấy tài khoản này. Tải lại danh sách.",
  );
  assert.match(sessionsReadProblem(403, "ACCESS_DENIED"), /chưa có quyền/u);
  assert.match(sessionsReadProblem(401, "AUTH_REQUIRED"), /Đăng nhập lại/u);
  for (const status of [null, 500, 503])
    assert.equal(
      sessionsReadProblem(status, null),
      "Chưa tải được danh sách. Kiểm tra kết nối rồi bấm Tải lại.",
    );
  assert.deepEqual(revokeOneText(204), {
    text: "Đã đăng xuất.",
    alert: false,
  });
  assert.equal(
    revokeOneText(403).text,
    "Bạn chưa có quyền đăng xuất lần đăng nhập này.",
  );
  assert.match(revokeOneText(null).text, /Chưa xác nhận/u);
  assert.match(revokeOneText(503).text, /Chưa xác nhận/u);
  assert.equal(
    revokeOneText(409).text,
    "Chưa đăng xuất được. Chọn “Tải lại” rồi thử lại.",
  );
  assert.match(REVOKE_ALL_UNCERTAIN, /Thử lại thao tác/u);
  assert.match(REVOKE_ALL_UNCERTAIN, /đăng xuất/u);
  assert.doesNotMatch(REVOKE_ALL_UNCERTAIN, /thu hồi/iu);
});

test("the reset dialog says the user must set a new password on next sign-in", () => {
  const recruiter = resetWarnings("recruiter");
  assert.equal(recruiter.length, 2);
  assert.equal(
    recruiter[0],
    "Người này sẽ bị đăng xuất ngay. Báo mật khẩu mới cho họ, ứng dụng không hiện lại.",
  );
  assert.doesNotMatch(recruiter[0], /phiên/iu);
  assert.doesNotMatch(recruiter[0], /Ghi lại/iu);
  assert.match(recruiter[1], /bắt buộc đổi mật khẩu mới/u);
  const admin = resetWarnings("admin");
  assert.equal(admin.length, 3);
  assert.match(admin[2], /quản trị viên/u);
});

test("display names refuse private-use, unassigned and stacked marks", () => {
  for (const bad of [
    `Tên${String.fromCodePoint(0xe000)}`,
    `Tên${String.fromCodePoint(0x0600)}`,
    `x${"\u0301".repeat(5)}`,
  ])
    assert.equal(displayNameDraft(bad).problem, DISPLAY_NAME_PROBLEM);
  assert.equal(displayNameDraft(`x${"\u0301".repeat(4)}`).problem, null);
  assert.equal(displayNameDraft(`\u00a0Nguyễn Lan\u3000`).value, "Nguyễn Lan");
});

/** A staff API that answers each command path from a queue, and the session it serves. */
async function staffServer(run) {
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-admin",
    role: "admin",
    expires_at: new Date(Date.now() + 60000).toISOString(),
  };
  const seen = [];
  const answers = [];
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      seen.push({
        method: request.method,
        url: request.url,
        key: request.headers["idempotency-key"] ?? null,
        body: text ? JSON.parse(text) : null,
      });
      const [status, body] = answers.shift() ?? [500, { code: "UNEXPECTED" }];
      response.statusCode = status;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(body));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-accounts",
    mode: "standalone",
    origin: `http://127.0.0.1:${server.address().port}`,
    timeoutMs: 1000,
  });
  assert(
    session.accept(session.ticket(), {
      token: "synthetic-private-test-token",
      identity,
    }),
  );
  try {
    await run({ commands: new AccountCommands(session), seen, answers });
  } finally {
    session.clear();
    await new Promise((resolve) => server.close(resolve));
  }
}

const base = {
  user_id: randomUUID(),
  login_name: "lan.nguyen",
  role: "recruiter",
  active: true,
  revision: 3,
  display_name: "Nguyễn Lan",
};

test("an uncertain reset is retried with the same key and body", () =>
  staffServer(async ({ commands, seen, answers }) => {
    const password = "SYNTHETIC mật khẩu đặt lại";
    const command = commands.begin({ kind: "reset", base }, password);
    assert(command);
    // One command at a time.
    assert.equal(commands.begin({ kind: "revoke-all", base }, ""), null);
    answers.push([503, { code: "DATABASE_UNAVAILABLE" }]);
    await commands.send(command);
    assert.deepEqual(command.outcome, { kind: "uncertain" });
    assert.equal(commands.command, command);
    answers.push([200, { ...base, revision: 4 }]);
    await commands.send(command);
    assert.deepEqual(command.outcome, {
      kind: "committed",
      record: { ...base, revision: 4 },
      revoked: null,
    });
    assert.equal(seen.length, 2);
    for (const call of seen) {
      assert.equal(call.method, "POST");
      assert.equal(call.url, `/staff/v1/users/${base.user_id}/password`);
      assert.equal(call.key, command.key);
      assert.deepEqual(call.body, { password, expected_revision: 3 });
    }
    // The password does not outlive the answer.
    assert.equal(command.request, null);
    commands.acknowledge(command);
    assert.equal(commands.command, null);
  }));

test("a 408 timeout on account commands stays uncertain and retries with the same key and body", () =>
  staffServer(async ({ commands, seen, answers }) => {
    const password = "SYNTHETIC mật khẩu quá hạn";
    const command = commands.begin({ kind: "reset", base }, password);
    assert(command);
    answers.push([408, { code: "REQUEST_TIMEOUT" }]);
    await commands.send(command);
    assert.deepEqual(command.outcome, { kind: "uncertain" });
    assert.notEqual(command.request, null);
    answers.push([200, { ...base, revision: 4 }]);
    await commands.send(command);
    assert.deepEqual(command.outcome, {
      kind: "committed",
      record: { ...base, revision: 4 },
      revoked: null,
    });
    assert.equal(seen.length, 2);
    assert.equal(seen[1].key, seen[0].key);
    assert.deepEqual(seen[1].body, seen[0].body);
    assert.equal(command.request, null);
    commands.acknowledge(command);
  }));

test("revoke-all sends no body and reads the count back", () =>
  staffServer(async ({ commands, seen, answers }) => {
    const command = commands.begin({ kind: "revoke-all", base }, "");
    answers.push([200, { user_id: base.user_id, revoked: 2 }]);
    await commands.send(command);
    assert.deepEqual(command.outcome, {
      kind: "committed",
      record: null,
      revoked: 2,
    });
    assert.deepEqual(seen, [
      {
        method: "POST",
        url: `/staff/v1/users/${base.user_id}/sessions/revoke`,
        key: command.key,
        body: null,
      },
    ]);
    commands.acknowledge(command);
    // A refusal is final: no retry is kept.
    const again = commands.begin({ kind: "revoke-all", base }, "");
    answers.push([409, { code: "IDEMPOTENCY_CONFLICT" }]);
    await commands.send(again);
    assert.deepEqual(again.outcome, {
      kind: "rejected",
      status: 409,
      code: "IDEMPOTENCY_CONFLICT",
    });
    assert.equal(again.request, null);
    assert.notEqual(again.key, command.key);
  }));

test("an emptied display name is sent as null, a new one normalised", () =>
  staffServer(async ({ commands, seen, answers }) => {
    const edit = commands.begin(
      {
        kind: "edit",
        base,
        role: "recruiter",
        active: true,
        displayName: "   ",
      },
      "",
    );
    answers.push([200, { ...base, revision: 4, display_name: null }]);
    await commands.send(edit);
    commands.acknowledge(edit);
    const create = commands.begin(
      {
        kind: "create",
        login: "synthetic-new",
        role: "recruiter",
        displayName: ` ${"Trần Bé".normalize("NFD")} `,
      },
      "SYNTHETIC mật khẩu tạo mới",
    );
    answers.push([200, { ...base, user_id: randomUUID(), revision: 1 }]);
    await commands.send(create);
    assert.deepEqual(
      seen.map((call) => [call.url, call.body]),
      [
        [
          `/staff/v1/users/${base.user_id}`,
          {
            expected_revision: 3,
            role: "recruiter",
            active: true,
            display_name: null,
          },
        ],
        [
          "/staff/v1/users",
          {
            login_name: "synthetic-new",
            role: "recruiter",
            password: "SYNTHETIC mật khẩu tạo mới",
            display_name: "Trần Bé",
          },
        ],
      ],
    );
    // A display name the server would refuse is never sent.
    commands.acknowledge(create);
    assert.equal(
      commands.begin(
        {
          kind: "edit",
          base,
          role: "recruiter",
          active: true,
          displayName: `Tên${String.fromCodePoint(0x202e)}`,
        },
        "",
      ),
      null,
    );
    assert.equal(seen.length, 2);
  }));

test("the browser accepts the login name rule the server hands to the account form", () => {
  const contract = JSON.parse(
    readFileSync(
      new URL("../contracts/generated/staff.openapi.json", import.meta.url),
      "utf8",
    ),
  );
  const { pattern } =
    contract.components.schemas.StaffCreate.properties.login_name;
  // An input's pattern is compiled with "v"; one it cannot compile is silently ignored.
  const rule = new RegExp(pattern, "v");
  for (const name of ["nhan-vien.1", "a_b", "0a"]) assert.match(name, rule);
  for (const name of ["-a", "Nhân", "a b", ""]) assert.doesNotMatch(name, rule);
});

test("mounted StaffAccounts refreshes on same-scope updateIdentity and clears on logout", async () => {
  const { StaffAccounts } = loadTsxModule(
    "apps/desktop/src/accounts/workspace.tsx",
  );
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-admin",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    password_change_required: true,
  };
  let liveIdentity = { ...identity };
  let adminRevision = 1;
  const recruiterId = randomUUID();
  const seen = [];
  const server = createServer((request, response) => {
    seen.push({ method: request.method, url: request.url });
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/staff/v1/access") {
      response.end(
        JSON.stringify({
          identity: liveIdentity,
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
        }),
      );
      return;
    }
    if (request.url === "/staff/v1/users") {
      response.end(
        JSON.stringify([
          {
            user_id: identity.user_id,
            login_name: identity.login_name,
            role: "admin",
            active: true,
            revision: adminRevision,
            display_name: `Quản trị viên ${String(adminRevision)}`,
            signed_in: true,
            last_sign_in_at: "2026-12-26T08:00:00Z",
          },
          {
            user_id: recruiterId,
            login_name: "lan.nguyen",
            role: "recruiter",
            active: true,
            revision: 3,
            display_name: "Nguyễn Lan",
            signed_in: false,
            last_sign_in_at: null,
          },
        ]),
      );
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-workspace",
    mode: "standalone",
    origin: `http://127.0.0.1:${server.address().port}`,
    timeoutMs: 1000,
  });
  const ticket = session.ticket();
  assert.equal(
    session.accept(ticket, {
      token: "synthetic-workspace-token",
      identity,
    }),
    true,
  );
  const view = mount(StaffAccounts, {
    session,
    blocked: false,
    recheckMs: 60_000,
  });
  try {
    await view.waitFor(
      () =>
        view.text().includes("Quản trị viên 1") &&
        view.text().includes("lan.nguyen"),
    );
    assert.equal(view.text().includes("Phiên bản"), false);
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );
    assert.equal(seen.filter((c) => c.url === "/staff/v1/access").length, 1);
    assert.equal(seen.filter((c) => c.url === "/staff/v1/users").length, 1);

    // Same-scope identity update (e.g. self password change) must keep list rendered and refresh.
    adminRevision = 2;
    liveIdentity = { ...identity, password_change_required: false };
    assert.equal(session.updateIdentity(ticket, liveIdentity), true);
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
      "same-scope updateIdentity must not switch StaffAccounts to error state",
    );
    assert.ok(
      view.text().includes("lan.nguyen"),
      "same-scope updateIdentity must keep account list rendered",
    );
    await view.waitFor(() => view.text().includes("Quản trị viên 2"));
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );
    assert.ok(view.text().includes("lan.nguyen"));
    assert.equal(seen.filter((c) => c.url === "/staff/v1/access").length, 2);
    assert.equal(seen.filter((c) => c.url === "/staff/v1/users").length, 2);

    // Logout (session.clear) loses authority scope -> clears list and enters error state.
    session.clear();
    await view.waitFor(
      () => view.find((n) => n.props.role === "alert") !== null,
    );
    assert.equal(
      view.find((n) => n.type === "tbody"),
      null,
    );
    assert.equal(view.text().includes("lan.nguyen"), false);
  } finally {
    view.unmount();
    session.clear();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("subscribeAuthorityScope distinguishes same-scope updates from role change, re-login, null scope, and logout", () => {
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-admin",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    password_change_required: true,
  };
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-scope",
    mode: "standalone",
    origin: "http://127.0.0.1:19999",
    timeoutMs: 1000,
  });
  const events = [];
  const unsubNull = subscribeAuthorityScope(session, {
    onSameScope: () => events.push("null:same"),
    onScopeLost: () => events.push("null:lost"),
  });
  const ticket = session.ticket();
  assert.equal(
    session.accept(ticket, { token: "synthetic-token", identity }),
    true,
  );
  unsubNull();

  const unsubActive = subscribeAuthorityScope(session, {
    onSameScope: () => events.push("active:same"),
    onScopeLost: () => events.push("active:lost"),
  });
  assert.equal(
    session.updateIdentity(ticket, {
      ...identity,
      password_change_required: false,
    }),
    true,
  );
  // Role change within the same ticket changes authorityScope -> must lose scope.
  assert.equal(
    session.updateIdentity(ticket, {
      ...identity,
      role: "recruiter",
      password_change_required: false,
    }),
    true,
  );
  session.clear();
  // Re-accepting the exact same identity on a new ticket generation -> still scope lost.
  assert.equal(
    session.accept(session.ticket(), { token: "synthetic-token-2", identity }),
    true,
  );
  unsubActive();
  // Further notifications after unsubscribe must not fire.
  session.clear();

  assert.deepEqual(events, [
    "null:lost",
    "active:same",
    "active:lost",
    "active:lost",
    "active:lost",
  ]);
});

test("mounted StaffAccounts handles super-hard races: role loss, delayed stale refresh vs logout, and unmount cleanup", async () => {
  const { StaffAccounts } = loadTsxModule(
    "apps/desktop/src/accounts/workspace.tsx",
  );
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-admin",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    password_change_required: true,
  };
  let liveIdentity = { ...identity };
  let adminRevision = 1;
  let holdAccess = null;
  let accessRelease = null;
  const server = createServer((request, response) => {
    const finish = () => {
      if (response.destroyed || response.writableEnded) return;
      response.setHeader("Content-Type", "application/json");
      if (request.url === "/staff/v1/access") {
        response.end(
          JSON.stringify({
            identity: liveIdentity,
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
          }),
        );
        return;
      }
      if (request.url === "/staff/v1/users") {
        response.end(
          JSON.stringify([
            {
              user_id: identity.user_id,
              login_name: identity.login_name,
              role: "admin",
              active: true,
              revision: adminRevision,
              display_name: `Quản trị viên ${String(adminRevision)}`,
              signed_in: true,
              last_sign_in_at: "2026-12-26T08:00:00Z",
            },
          ]),
        );
        return;
      }
      response.statusCode = 404;
      response.end("{}");
    };
    if (request.url === "/staff/v1/access" && holdAccess) {
      const gate = holdAccess;
      holdAccess = null;
      gate.arrived();
      gate.promise.then(finish, finish);
      return;
    }
    finish();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const makeSession = () => {
    const session = new MemorySessionState({
      instanceId: identity.instance_id,
      realmKey: "synthetic-workspace-race",
      mode: "standalone",
      origin,
      timeoutMs: 1000,
    });
    const ticket = session.ticket();
    assert.equal(
      session.accept(ticket, { token: "synthetic-race-token", identity }),
      true,
    );
    return { session, ticket };
  };

  try {
    // 1. Delayed same-scope refresh interrupted by logout must NOT repopulate rows when server replies.
    {
      const { session, ticket } = makeSession();
      const view = mount(StaffAccounts, {
        session,
        blocked: false,
        recheckMs: 60_000,
      });
      try {
        await view.waitFor(() => view.text().includes("Quản trị viên 1"));
        let arrivedResolve;
        const arrived = new Promise((r) => {
          arrivedResolve = r;
        });
        const release = new Promise((r) => {
          accessRelease = r;
        });
        holdAccess = { arrived: arrivedResolve, promise: release };
        adminRevision = 99;
        liveIdentity = { ...identity, password_change_required: false };
        assert.equal(session.updateIdentity(ticket, liveIdentity), true);
        await waitWithin(arrived, 2000, "delayed refresh /staff/v1/access");
        // Logout while refresh is in-flight.
        session.clear();
        accessRelease();
        await view.waitFor(
          () => view.find((n) => n.props.role === "alert") !== null,
        );
        await view.flush();
        assert.equal(
          view.find((n) => n.type === "tbody"),
          null,
        );
        assert.equal(view.text().includes("Quản trị viên 99"), false);
      } finally {
        holdAccess = null;
        accessRelease?.();
        view.unmount();
        session.clear();
      }
    }

    // 2. Role change inside updateIdentity loses authority scope -> clears table and enters error state.
    {
      adminRevision = 5;
      liveIdentity = { ...identity };
      const { session, ticket } = makeSession();
      const view = mount(StaffAccounts, {
        session,
        blocked: false,
        recheckMs: 60_000,
      });
      try {
        await view.waitFor(() => view.text().includes("Quản trị viên 5"));
        assert.equal(
          session.updateIdentity(ticket, {
            ...identity,
            role: "recruiter",
            password_change_required: false,
          }),
          true,
        );
        await view.waitFor(
          () => view.find((n) => n.props.role === "alert") !== null,
        );
        assert.equal(
          view.find((n) => n.type === "tbody"),
          null,
        );
        assert.equal(view.text().includes("Quản trị viên 5"), false);
      } finally {
        view.unmount();
        session.clear();
      }
    }

    // 3. Rapid burst of same-scope updates + unmount with in-flight request cleans up with zero errors.
    {
      adminRevision = 10;
      liveIdentity = { ...identity };
      const { session, ticket } = makeSession();
      const view = mount(StaffAccounts, {
        session,
        blocked: false,
        recheckMs: 60_000,
      });
      try {
        await view.waitFor(() => view.text().includes("Quản trị viên 10"));
        adminRevision = 11;
        liveIdentity = { ...identity, password_change_required: false };
        session.updateIdentity(ticket, liveIdentity);
        adminRevision = 12;
        session.updateIdentity(ticket, liveIdentity);
        await view.waitFor(() => view.text().includes("Quản trị viên 12"));
        assert.equal(
          view.find((n) => n.props.role === "alert"),
          null,
        );

        // Unmount while a third refresh is in-flight, then resolve server and clear session.
        let arrivedResolve;
        const arrived = new Promise((r) => {
          arrivedResolve = r;
        });
        const release = new Promise((r) => {
          accessRelease = r;
        });
        holdAccess = { arrived: arrivedResolve, promise: release };
        adminRevision = 13;
        session.updateIdentity(ticket, liveIdentity);
        await waitWithin(
          arrived,
          2000,
          "third in-flight refresh /staff/v1/access",
        );
        view.unmount();
        accessRelease();
        session.clear();
        await Promise.resolve();
      } finally {
        holdAccess = null;
        accessRelease?.();
        view.unmount();
        session.clear();
      }
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

function waitWithin(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Timed out after ${ms}ms waiting for ${label}`)),
        ms,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

test("Pass1: StaffAccounts preserves open Edit/Reset/Sessions drafts and handles pagination cleanly across same-scope updateIdentity", async () => {
  const { StaffAccounts } = loadTsxModule(
    "apps/desktop/src/accounts/workspace.tsx",
  );
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-admin",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    password_change_required: false,
  };
  const recruiter1 = randomUUID();
  const recruiter2 = randomUUID();
  let adminRevision = 1;
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname === "/staff/v1/access") {
      response.end(
        JSON.stringify({
          identity,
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
            page_size: 2,
            staff_limit: 200,
          },
        }),
      );
      return;
    }
    if (url.pathname === "/staff/v1/users") {
      const after = url.searchParams.get("after");
      if (!after) {
        response.end(
          JSON.stringify([
            {
              user_id: identity.user_id,
              login_name: identity.login_name,
              role: "admin",
              active: true,
              revision: adminRevision,
              display_name: `Quản trị viên ${String(adminRevision)}`,
              signed_in: true,
              last_sign_in_at: "2026-12-26T08:00:00Z",
            },
            {
              user_id: recruiter1,
              login_name: "lan.nguyen",
              role: "recruiter",
              active: true,
              revision: 3,
              display_name: "Nguyễn Lan",
              signed_in: false,
              last_sign_in_at: "2026-12-25T09:00:00Z",
            },
          ]),
        );
      } else {
        response.end(
          JSON.stringify([
            {
              user_id: recruiter2,
              login_name: "minh.tran",
              role: "recruiter",
              active: true,
              revision: 1,
              display_name: "Trần Minh",
              signed_in: false,
              last_sign_in_at: null,
            },
          ]),
        );
      }
      return;
    }
    if (url.pathname === `/staff/v1/users/${recruiter1}/sessions`) {
      response.end(
        JSON.stringify({
          user_id: recruiter1,
          sessions: [],
          as_of: new Date().toISOString(),
        }),
      );
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-workspace-draft",
    mode: "standalone",
    origin: `http://127.0.0.1:${server.address().port}`,
    timeoutMs: 1000,
  });
  const ticket = session.ticket();
  assert.equal(
    session.accept(ticket, { token: "synthetic-draft-token", identity }),
    true,
  );
  const view = mount(StaffAccounts, {
    session,
    blocked: false,
    recheckMs: 60_000,
  });
  try {
    await view.waitFor(() => view.text().includes("lan.nguyen"));
    assert.ok(view.text().includes("Đang hiện 2 tài khoản, còn nữa"));
    // Load page 2 via pagination button.
    const loadMoreBtn = view.find(
      (n) => n.type === "button" && n.text() === "Tải thêm tài khoản",
    );
    assert.equal(loadMoreBtn.props.disabled, false);
    loadMoreBtn.props.onClick();
    await view.waitFor(() => view.text().includes("minh.tran"));
    assert.ok(view.text().includes("Có 3 tài khoản"));
    assert.equal(
      view.find(
        (n) => n.type === "button" && n.text() === "Tải thêm tài khoản",
      ),
      null,
      "Tải thêm tài khoản must not render when more is false",
    );

    // 1. Open Edit dialog with unsaved displayName draft, trigger same-scope updateIdentity.
    const editBtn = view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Chỉnh sửa tài khoản lan.nguyen",
    );
    editBtn.props.onClick();
    await view.flush();
    const displayInput = view.findAll((n) => n.type === "input")[1];
    displayInput.props.onChange({ target: { value: "Bản nháp chưa lưu" } });
    await view.flush();

    adminRevision = 2;
    assert.equal(session.updateIdentity(ticket, { ...identity }), true);
    await view.waitFor(() => view.text().includes("Quản trị viên 2"));
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
      "same-scope refresh must not flash alert while Edit dialog is open",
    );
    assert.ok(
      view.find((n) => n.props.role === "dialog"),
      "Edit dialog must stay open",
    );
    assert.equal(
      view.findAll((n) => n.type === "input")[1].props.value,
      "Bản nháp chưa lưu",
      "unsaved Edit draft must survive same-scope refresh",
    );
    // Close Edit dialog.
    view
      .find((n) => n.type === "button" && n.text() === "Đóng")
      .props.onClick();
    await view.flush();

    // 2. Open ResetDialog with typed password draft, trigger same-scope updateIdentity.
    const resetBtn = view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Đặt lại mật khẩu cho Nguyễn Lan",
    );
    resetBtn.props.onClick();
    await view.flush();
    view
      .findAll((n) => n.type === "input")[0]
      .props.onChange({ target: { value: "SYNTHETIC nháp mật khẩu 01" } });
    await view.flush();

    adminRevision = 3;
    assert.equal(session.updateIdentity(ticket, { ...identity }), true);
    await view.waitFor(() => view.text().includes("Quản trị viên 3"));
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );
    assert.ok(
      view.find((n) => n.props.role === "dialog"),
      "ResetDialog must stay open",
    );
    assert.equal(
      view.findAll((n) => n.type === "input")[0].props.value,
      "SYNTHETIC nháp mật khẩu 01",
      "unsaved ResetDialog draft must survive same-scope refresh",
    );
    view
      .find((n) => n.type === "button" && n.text() === "Đóng")
      .props.onClick();
    await view.flush();

    // 3. Open SessionsDialog, trigger same-scope updateIdentity -> stays open without alert.
    const sessionsBtn = view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Xem các lần đăng nhập của Nguyễn Lan",
    );
    assert.equal(sessionsBtn.text(), "Các lần đăng nhập");
    sessionsBtn.props.onClick();
    await view.waitFor(() =>
      view.text().includes("Không có lần đăng nhập nào đang mở"),
    );
    adminRevision = 4;
    assert.equal(session.updateIdentity(ticket, { ...identity }), true);
    await view.waitFor(() => view.text().includes("Quản trị viên 4"));
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );
    assert.ok(
      view.find((n) => n.props.role === "dialog"),
      "SessionsDialog must stay open across same-scope refresh",
    );
    // Pagination button re-enabled for reloading page 2 cleanly.
    assert.equal(
      view.find((n) => n.type === "button" && n.text() === "Tải thêm tài khoản")
        .props.disabled,
      false,
    );
  } finally {
    view.unmount();
    session.clear();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("V19: STAFF_LIMIT refusal explains deactivated accounts count toward the limit and guides reusing one", () => {
  const { saveRefusalMessage } = loadTsxModule(
    "apps/desktop/src/accounts/editor-dialog.tsx",
  );
  const message = saveRefusalMessage(
    { kind: "create", login: "new.staff", role: "recruiter", displayName: "" },
    409,
    "STAFF_LIMIT",
  );
  assert.doesNotMatch(message, /của cơ quan/u);
  assert.match(message, /tính cả tài khoản đã ngừng/u);
  assert.match(message, /dùng lại/u);
  assert.doesNotMatch(
    message,
    /Ngừng kích hoạt tài khoản không dùng trước khi thêm mới/u,
  );
});

test("L14: AccountEditorDialog display-name help accurately names where display_name appears", () => {
  const { AccountEditorDialog } = loadTsxModule(
    "apps/desktop/src/accounts/editor-dialog.tsx",
  );
  const noop = () => {};
  const view = mount(AccountEditorDialog, {
    editor: {
      kind: "create",
      login: "",
      role: "recruiter",
      displayName: "",
    },
    access: {
      identity: {
        instance_id: randomUUID(),
        tenant_id: randomUUID(),
        user_id: randomUUID(),
        session_id: randomUUID(),
        login_name: "synthetic-admin",
        role: "admin",
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      },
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
    },
    own: false,
    locked: false,
    password: "",
    visible: false,
    nameProblem: "",
    formError: "",
    conflict: false,
    confirmedDisable: false,
    command: null,
    reading: false,
    error: "",
    more: false,
    latest: undefined,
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
    const text = view.text();
    assert.equal(
      text.includes("Tên mọi người thấy trên màn hình"),
      false,
      "help text must not falsely claim display_name appears everywhere",
    );
    assert.ok(
      text.includes(
        "Tên đồng nghiệp nhìn thấy. Để trống thì dùng tên đăng nhập.",
      ),
    );
  } finally {
    view.unmount();
  }
});

test("V20: StaffAccounts preserves open dialogs and drafts on transient 503 and blocked toggles, locks buttons when blocked, and clears on 401/403/permission loss", async () => {
  const { StaffAccounts } = loadTsxModule(
    "apps/desktop/src/accounts/workspace.tsx",
  );
  const { staleRefreshNotice } = loadTsxModule("apps/desktop/src/refresh.ts");
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-admin",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    password_change_required: false,
  };
  const recruiterId = randomUUID();
  let recruiterRevision = 3;
  let recruiterDisplayName = "Nguyễn Lan";
  let accessMode = "ok";
  let accessCalls = 0;
  const editPosts = [];

  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      response.setHeader("Content-Type", "application/json");
      const url = new URL(request.url, "http://127.0.0.1");
      if (request.method === "GET" && url.pathname === "/auth/v1/session") {
        response.end(JSON.stringify(identity));
        return;
      }
      if (request.method === "GET" && url.pathname === "/staff/v1/access") {
        accessCalls += 1;
        if (accessMode === "503") {
          response.statusCode = 503;
          response.end(JSON.stringify({ code: "SERVICE_UNAVAILABLE" }));
          return;
        }
        if (accessMode === "401") {
          response.statusCode = 401;
          response.end(JSON.stringify({ code: "AUTH_DENIED" }));
          return;
        }
        if (accessMode === "403") {
          response.statusCode = 403;
          response.end(JSON.stringify({ code: "ACCESS_DENIED" }));
          return;
        }
        response.end(
          JSON.stringify({
            identity,
            permissions:
              accessMode === "no-manage" ? ["company.read"] : ["staff.manage"],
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
          }),
        );
        return;
      }
      if (request.method === "GET" && url.pathname === "/staff/v1/users") {
        response.end(
          JSON.stringify([
            {
              user_id: identity.user_id,
              login_name: identity.login_name,
              role: "admin",
              active: true,
              revision: 1,
              display_name: "Quản trị viên",
              signed_in: true,
              last_sign_in_at: "2026-12-26T08:00:00Z",
            },
            {
              user_id: recruiterId,
              login_name: "lan.nguyen",
              role: "recruiter",
              active: true,
              revision: recruiterRevision,
              display_name: recruiterDisplayName,
              signed_in: false,
              last_sign_in_at: null,
            },
          ]),
        );
        return;
      }
      if (
        request.method === "POST" &&
        url.pathname === `/staff/v1/users/${recruiterId}`
      ) {
        const body = text ? JSON.parse(text) : null;
        editPosts.push(body);
        recruiterRevision += 1;
        recruiterDisplayName = body?.display_name ?? null;
        response.end(
          JSON.stringify({
            user_id: recruiterId,
            login_name: "lan.nguyen",
            role: body?.role ?? "recruiter",
            active: body?.active ?? true,
            revision: recruiterRevision,
            display_name: recruiterDisplayName,
          }),
        );
        return;
      }
      response.statusCode = 404;
      response.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-workspace-v20",
    mode: "standalone",
    origin: `http://127.0.0.1:${server.address().port}`,
    timeoutMs: 1000,
  });
  assert.equal(
    session.accept(session.ticket(), {
      token: "synthetic-v20-token",
      identity,
    }),
    true,
  );
  const view = mount(StaffAccounts, {
    session,
    blocked: false,
    recheckMs: 60_000,
  });
  try {
    await view.waitFor(() => view.text().includes("lan.nguyen"));

    // Scenario A: Transient 503 on background /staff/v1/access keeps Create dialog and all typed drafts intact.
    view
      .find((n) => n.type === "button" && n.text() === "Thêm tài khoản")
      .props.onClick();
    await view.flush();
    const typed = ["hoa.le", "Lê Hoa Nháp", "SYNTHETIC mật khẩu tạo mới 20"];
    assert.equal(view.findAll((n) => n.type === "input").length, typed.length);
    for (const [index, value] of typed.entries()) {
      view
        .findAll((n) => n.type === "input")
        [index].props.onChange({ target: { value } });
      await view.flush();
    }

    accessMode = "503";
    const callsBefore503 = accessCalls;
    globalThis.window.dispatchEvent({ type: "focus" });
    await view.waitFor(() => view.text().includes(staleRefreshNotice));
    assert.ok(accessCalls > callsBefore503);
    assert.ok(
      view.find((n) => n.props.role === "dialog"),
      "Create dialog must stay open after transient 503",
    );
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
      "transient 503 must not replace screen with error alert",
    );
    const keptCreateInputs = view.findAll((n) => n.type === "input");
    assert.equal(keptCreateInputs[0].props.value, "hoa.le");
    assert.equal(keptCreateInputs[1].props.value, "Lê Hoa Nháp");
    assert.equal(
      keptCreateInputs[2].props.value,
      "SYNTHETIC mật khẩu tạo mới 20",
    );
    assert.ok(view.text().includes("lan.nguyen"));

    accessMode = "ok";
    globalThis.window.dispatchEvent({ type: "focus" });
    await view.waitFor(() => !view.text().includes(staleRefreshNotice));
    view
      .find((n) => n.type === "button" && n.text() === "Đóng")
      .props.onClick();
    await view.flush();

    // Scenario B1: blocked false -> true -> false keeps open Edit dialog and draft, locks buttons while blocked, then unlocks for submit.
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.props["aria-label"] === "Chỉnh sửa tài khoản lan.nguyen",
      )
      .props.onClick();
    await view.flush();
    view
      .findAll((n) => n.type === "input")[1]
      .props.onChange({ target: { value: "Nguyễn Lan Nháp V20" } });
    await view.flush();
    assert.equal(
      view.find((n) => n.type === "button" && n.props.type === "submit").props
        .disabled,
      false,
    );

    view.rerender({ session, blocked: true, recheckMs: 60_000 });
    await view.flush();
    assert.ok(
      view.find((n) => n.props.role === "dialog"),
      "Edit dialog must stay open when blocked becomes true",
    );
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
      "blocked after load must not wipe screen to error alert",
    );
    assert.equal(
      view.findAll((n) => n.type === "input")[1].props.value,
      "Nguyễn Lan Nháp V20",
    );
    assert.ok(view.text().includes("Chưa xác nhận được phiên"));
    assert.equal(
      view.find((n) => n.type === "button" && n.props.type === "submit").props
        .disabled,
      true,
    );
    assert.equal(
      view.find((n) => n.type === "button" && n.text() === "Thêm tài khoản")
        .props.disabled,
      true,
    );
    assert.equal(
      view.find(
        (n) =>
          n.type === "button" &&
          n.props["aria-label"] === "Chỉnh sửa tài khoản lan.nguyen",
      ).props.disabled,
      true,
    );
    assert.equal(
      view.find((n) => n.type === "button" && n.text() === "Tải lại danh sách")
        .props.disabled,
      true,
    );
    assert.equal(
      view.find((n) => n.type === "button" && n.text() === "Đóng").props
        .disabled,
      false,
    );
    // Attempting to submit while blocked must not send any request.
    view.find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    await view.flush();
    assert.equal(editPosts.length, 0);

    const callsBeforeUnblock = accessCalls;
    view.rerender({ session, blocked: false, recheckMs: 60_000 });
    await view.waitFor(
      () =>
        accessCalls > callsBeforeUnblock &&
        view.find((n) => n.type === "button" && n.props.type === "submit")
          ?.props.disabled === false,
    );
    assert.equal(
      view.findAll((n) => n.type === "input")[1].props.value,
      "Nguyễn Lan Nháp V20",
    );
    view.find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    await view.waitFor(
      () =>
        view.find((n) => n.props.role === "dialog") === null &&
        view.text().includes("Đã cập nhật tài khoản."),
    );
    assert.equal(editPosts.length, 1);
    assert.equal(editPosts[0].display_name, "Nguyễn Lan Nháp V20");

    // Scenario B2 + C1: ResetDialog keeps typed passwords across blocked toggle, then 403 closes dialog and clears screen.
    view
      .find(
        (n) =>
          n.type === "button" &&
          typeof n.props["aria-label"] === "string" &&
          n.props["aria-label"].startsWith("Đặt lại mật khẩu cho "),
      )
      .props.onClick();
    await view.flush();
    const resetInputs = view.findAll((n) => n.type === "input");
    resetInputs[0].props.onChange({
      target: { value: "SYNTHETIC mật khẩu giữ V20" },
    });
    resetInputs[1].props.onChange({
      target: { value: "SYNTHETIC mật khẩu giữ V20" },
    });
    await view.flush();

    view.rerender({ session, blocked: true, recheckMs: 60_000 });
    await view.flush();
    assert.ok(view.find((n) => n.props.role === "dialog"));
    assert.equal(
      view.findAll((n) => n.type === "input")[0].props.value,
      "SYNTHETIC mật khẩu giữ V20",
    );
    assert.equal(
      view.findAll((n) => n.type === "input")[1].props.value,
      "SYNTHETIC mật khẩu giữ V20",
    );
    assert.equal(
      view.find((n) => n.type === "button" && n.props.type === "submit").props
        .disabled,
      true,
    );

    const callsBeforeUnblock2 = accessCalls;
    view.rerender({ session, blocked: false, recheckMs: 60_000 });
    await view.waitFor(
      () =>
        accessCalls > callsBeforeUnblock2 &&
        view.find((n) => n.type === "button" && n.props.type === "submit")
          ?.props.disabled === false,
    );

    accessMode = "403";
    globalThis.window.dispatchEvent({ type: "focus" });
    await view.waitFor(
      () => view.find((n) => n.props.role === "alert") !== null,
    );
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
      "403 authority loss must close open ResetDialog",
    );
    assert.equal(
      view.find((n) => n.type === "tbody"),
      null,
      "403 authority loss must clear account table",
    );

    // Scenario C2: 401 authority loss closes open Edit dialog and clears screen.
    accessMode = "ok";
    view
      .find((n) => n.type === "button" && n.text() === "Kiểm tra lại quyền")
      .props.onClick();
    await view.waitFor(() => view.text().includes("lan.nguyen"));
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.props["aria-label"] === "Chỉnh sửa tài khoản lan.nguyen",
      )
      .props.onClick();
    await view.flush();
    view
      .findAll((n) => n.type === "input")[1]
      .props.onChange({ target: { value: "Nháp trước 401" } });
    await view.flush();

    accessMode = "401";
    globalThis.window.dispatchEvent({ type: "focus" });
    await view.waitFor(
      () => view.find((n) => n.props.role === "alert") !== null,
    );
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );
    assert.equal(
      view.find((n) => n.type === "tbody"),
      null,
    );

    // Scenario C3: 200 without staff.manage closes open Edit dialog and switches to denied view.
    // 401 cleared MemorySessionState, so re-accept the session before testing permission loss.
    accessMode = "ok";
    assert.equal(
      session.accept(session.ticket(), {
        token: "synthetic-v20-token-2",
        identity,
      }),
      true,
    );
    view
      .find((n) => n.type === "button" && n.text() === "Kiểm tra lại quyền")
      .props.onClick();
    await view.waitFor(() => view.text().includes("lan.nguyen"));
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.props["aria-label"] === "Chỉnh sửa tài khoản lan.nguyen",
      )
      .props.onClick();
    await view.flush();
    view
      .findAll((n) => n.type === "input")[1]
      .props.onChange({ target: { value: "Nháp trước thu quyền" } });
    await view.flush();

    accessMode = "no-manage";
    globalThis.window.dispatchEvent({ type: "focus" });
    await view.waitFor(() => view.tree().length === 0);
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );
    assert.equal(
      view.find((n) => n.type === "tbody"),
      null,
    );
    assert.equal(
      view.text().includes("Bạn chưa có quyền quản lý tài khoản nhân viên"),
      false,
    );
  } finally {
    view.unmount();
    session.clear();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("R22: StaffAccounts reloads users after blocked interrupts initial fetch or after 503 without wiping list error", async () => {
  const { StaffAccounts } = loadTsxModule(
    "apps/desktop/src/accounts/workspace.tsx",
  );
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-admin",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    password_change_required: false,
  };
  const recruiterId = randomUUID();
  let usersMode = "ok";
  let usersCalls = 0;
  let holdUsers = null;

  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    const url = new URL(request.url, "http://127.0.0.1");
    if (request.method === "GET" && url.pathname === "/staff/v1/access") {
      response.end(
        JSON.stringify({
          identity,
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
        }),
      );
      return;
    }
    if (request.method === "GET" && url.pathname === "/staff/v1/users") {
      usersCalls += 1;
      const sendUsers = () => {
        if (response.destroyed || response.writableEnded) return;
        if (usersMode === "503") {
          response.statusCode = 503;
          response.end(JSON.stringify({ code: "SERVICE_UNAVAILABLE" }));
          return;
        }
        response.end(
          JSON.stringify([
            {
              user_id: identity.user_id,
              login_name: identity.login_name,
              role: "admin",
              active: true,
              revision: 1,
              display_name: "Quản trị viên",
              signed_in: true,
              last_sign_in_at: "2026-12-26T08:00:00Z",
            },
            {
              user_id: recruiterId,
              login_name: "lan.nguyen",
              role: "recruiter",
              active: true,
              revision: 3,
              display_name: "Nguyễn Lan",
              signed_in: false,
              last_sign_in_at: null,
            },
          ]),
        );
      };
      if (holdUsers) {
        const gate = holdUsers;
        holdUsers = null;
        gate.arrived();
        gate.promise.then(sendUsers, sendUsers);
        return;
      }
      sendUsers();
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const makeSession = (realmKey) => {
    const session = new MemorySessionState({
      instanceId: identity.instance_id,
      realmKey,
      mode: "standalone",
      origin,
      timeoutMs: 1000,
    });
    assert.equal(
      session.accept(session.ticket(), {
        token: "synthetic-r22-token",
        identity,
      }),
      true,
    );
    return session;
  };

  try {
    // Case A: access returns 200, users fetch is aborted by blocked -> unblocking must reload users.
    {
      const session = makeSession("synthetic-r22-case-a");
      let arrivedResolve;
      const arrived = new Promise((r) => {
        arrivedResolve = r;
      });
      let releaseUsers;
      const release = new Promise((r) => {
        releaseUsers = r;
      });
      holdUsers = { arrived: arrivedResolve, promise: release };
      usersMode = "ok";
      const view = mount(StaffAccounts, {
        session,
        blocked: false,
        recheckMs: 60_000,
      });
      try {
        await waitWithin(arrived, 2000, "initial /staff/v1/users");
        await view.flush();
        view.rerender({ session, blocked: true, recheckMs: 60_000 });
        await view.flush();
        releaseUsers();
        await view.flush();
        assert.equal(view.text().includes("lan.nguyen"), false);

        const usersBeforeUnblock = usersCalls;
        view.rerender({ session, blocked: false, recheckMs: 60_000 });
        await view.waitFor(() => view.text().includes("lan.nguyen"));
        assert.ok(
          usersCalls > usersBeforeUnblock,
          "unblocking after an aborted initial list fetch must reload /staff/v1/users",
        );
        assert.equal(
          view.find((n) => n.props.role === "alert"),
          null,
        );
      } finally {
        holdUsers = null;
        releaseUsers?.();
        view.unmount();
        session.clear();
      }
    }

    // Case B: users returns 503 -> blocked toggle retries /staff/v1/users without access check wiping list error.
    {
      const session = makeSession("synthetic-r22-case-b");
      let releaseRetryUsers;
      usersMode = "503";
      holdUsers = null;
      const view = mount(StaffAccounts, {
        session,
        blocked: false,
        recheckMs: 60_000,
      });
      try {
        await view.waitFor(() =>
          view.text().includes("Chưa tải được danh sách tài khoản."),
        );
        assert.equal(
          view.text().includes("Trang hiện tại chưa có tài khoản."),
          false,
        );

        view.rerender({ session, blocked: true, recheckMs: 60_000 });
        await view.flush();
        assert.ok(
          view.text().includes("Chưa tải được danh sách tài khoản."),
          "list load error must stay visible while blocked",
        );

        let retryArrivedResolve;
        const retryArrived = new Promise((r) => {
          retryArrivedResolve = r;
        });
        const retryRelease = new Promise((r) => {
          releaseRetryUsers = r;
        });
        holdUsers = { arrived: retryArrivedResolve, promise: retryRelease };
        const usersBeforeRetry = usersCalls;
        view.rerender({ session, blocked: false, recheckMs: 60_000 });
        await waitWithin(
          retryArrived,
          2000,
          "retry /staff/v1/users after 503 and unblock",
        );
        await view.flush();
        assert.ok(
          usersCalls > usersBeforeRetry,
          "unblocking after a 503 list failure must automatically retry /staff/v1/users",
        );
        assert.ok(
          view.text().includes("Đang tải danh sách tài khoản"),
          "list reload indicator should be visible while retry is in flight",
        );
        assert.ok(
          view.text().includes("Chưa tải được danh sách tài khoản."),
          "access check completing before list load must not wipe the list error banner",
        );
        assert.equal(
          view.text().includes("Trang hiện tại chưa có tài khoản."),
          false,
        );

        releaseRetryUsers();
        await view.waitFor(
          () => !view.text().includes("Đang tải danh sách tài khoản"),
        );
        assert.ok(
          view.text().includes("Chưa tải được danh sách tài khoản."),
          "repeated 503 must keep showing the list load error",
        );
        assert.equal(
          view.text().includes("Trang hiện tại chưa có tài khoản."),
          false,
        );

        // Once the server recovers, unblocking reloads rows and clears the error.
        usersMode = "ok";
        view.rerender({ session, blocked: true, recheckMs: 60_000 });
        await view.flush();
        view.rerender({ session, blocked: false, recheckMs: 60_000 });
        await view.waitFor(() => view.text().includes("lan.nguyen"));
        assert.equal(
          view.find((n) => n.props.role === "alert"),
          null,
        );
      } finally {
        holdUsers = null;
        releaseRetryUsers?.();
        view.unmount();
        session.clear();
      }
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("R30: SessionsDialog reloads sessions when blocked clears after revokeOne finishes while blocked", async () => {
  const { SessionsDialog } = loadTsxModule(
    "apps/desktop/src/accounts/sessions-dialog.tsx",
  );
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-admin",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const targetStaff = {
    user_id: randomUUID(),
    login_name: "lan.nguyen",
    display_name: "Nguyễn Lan",
    role: "recruiter",
    active: true,
    revision: 3,
  };
  const sessId = randomUUID();
  let revoked = false;
  let sessionGetCalls = 0;
  const revokeBodies = [];
  let holdRevoke = null;

  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      response.setHeader("Content-Type", "application/json");
      const url = new URL(request.url, "http://127.0.0.1");
      if (
        request.method === "GET" &&
        url.pathname === `/staff/v1/users/${targetStaff.user_id}/sessions`
      ) {
        sessionGetCalls += 1;
        response.end(
          JSON.stringify({
            user_id: targetStaff.user_id,
            as_of: "2026-12-20T09:00:00Z",
            sessions: [
              {
                session_id: sessId,
                created_at: "2026-12-20T08:00:00Z",
                expires_at: "2026-12-20T16:00:00Z",
                state: revoked ? "ended" : "active",
                end_reason: revoked ? "revoked" : null,
                ended_at: revoked ? "2026-12-20T08:30:00Z" : null,
                current: false,
              },
            ],
          }),
        );
        return;
      }
      if (request.method === "POST" && url.pathname === "/auth/v1/revoke") {
        revokeBodies.push(text ? JSON.parse(text) : null);
        const finishRevoke = () => {
          if (response.destroyed || response.writableEnded) return;
          revoked = true;
          response.statusCode = 200;
          response.end("{}");
        };
        if (holdRevoke) {
          const gate = holdRevoke;
          holdRevoke = null;
          gate.arrived();
          gate.promise.then(finishRevoke, finishRevoke);
          return;
        }
        finishRevoke();
        return;
      }
      response.statusCode = 404;
      response.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-r30-sessions",
    mode: "standalone",
    origin: `http://127.0.0.1:${server.address().port}`,
    timeoutMs: 1000,
  });
  assert.equal(
    session.accept(session.ticket(), {
      token: "synthetic-r30-token",
      identity,
    }),
    true,
  );
  const noop = () => {};
  const makeProps = (blocked) => ({
    session,
    base: targetStaff,
    own: false,
    command: null,
    blocked,
    stale: false,
    reloadToken: 0,
    notice: null,
    onRevokeAll: noop,
    onRetry: noop,
    onClose: noop,
  });

  try {
    let releaseRevoke;
    const view = mount(SessionsDialog, makeProps(false));
    try {
      await view.waitFor(
        () =>
          view.text().includes("Đang mở") &&
          view.text().includes("Đăng xuất lần này"),
      );
      assert.ok(view.text().includes("Các lần đăng nhập của Nguyễn Lan"));
      assert.ok(view.text().includes("Đăng xuất khỏi mọi nơi"));
      const times = view.findAll((n) => n.type === "time");
      assert.ok(
        times.some(
          (n) =>
            n.props.dateTime === "2026-12-20T08:00:00Z" &&
            n.props.title === "2026-12-20T08:00:00Z",
        ),
      );
      assert.ok(
        times.some(
          (n) =>
            n.props.dateTime === "2026-12-20T16:00:00Z" &&
            n.props.title === "2026-12-20T16:00:00Z",
        ),
      );
      assert.equal(
        sessionGetCalls,
        1,
        "initial mount must fetch sessions once",
      );

      let revokeArrivedResolve;
      const revokeArrived = new Promise((r) => {
        revokeArrivedResolve = r;
      });
      const revokeRelease = new Promise((r) => {
        releaseRevoke = r;
      });
      holdRevoke = { arrived: revokeArrivedResolve, promise: revokeRelease };

      const revokeBtn = view.find(
        (n) => n.type === "button" && n.text() === "Đăng xuất lần này",
      );
      assert.ok(revokeBtn);
      revokeBtn.props.onClick();
      await waitWithin(revokeArrived, 2000, "in-flight /auth/v1/revoke");
      assert.deepEqual(revokeBodies, [{ session_id: sessId }]);

      // blocked turns true before POST /auth/v1/revoke finishes, skipping the post-revoke reload.
      view.rerender(makeProps(true));
      await view.flush();
      releaseRevoke();
      await view.waitFor(() => view.text().includes("Đã đăng xuất."));
      await view.flush();
      assert.equal(sessionGetCalls, 1);

      // Once blocked clears, SessionsDialog must reload the list and show the revoked state.
      view.rerender(makeProps(false));
      await view.waitFor(() =>
        view.text().includes("Đã kết thúc · Quản trị viên đăng xuất"),
      );
      assert.equal(
        sessionGetCalls,
        2,
        "clearing blocked must reload the session list once",
      );
      assert.equal(view.text().includes("Đang mở"), false);
      assert.equal(
        view.find(
          (n) => n.type === "button" && n.text() === "Đăng xuất lần này",
        ),
        null,
      );
      assert.ok(view.text().includes("Đã đăng xuất."));
      assert.equal(view.text().includes("thu hồi"), false);
    } finally {
      holdRevoke = null;
      releaseRevoke?.();
      view.unmount();
    }

    // Pending revoke-all and initial loading both use consistent "đăng xuất" / "các lần đăng nhập" copy.
    const pendingView = mount(SessionsDialog, {
      ...makeProps(true),
      command: {
        editor: { kind: "revoke-all", base: targetStaff },
        key: "k-pending",
        scope: "scope",
        active: true,
        outcome: null,
        request: null,
      },
    });
    try {
      assert.ok(pendingView.text().includes("Đang tải các lần đăng nhập…"));
      assert.ok(pendingView.text().includes("Đang chờ kết quả đăng xuất"));
      assert.ok(pendingView.text().includes("Đang đăng xuất…"));
      assert.equal(pendingView.text().includes("thu hồi"), false);
    } finally {
      pendingView.unmount();
    }

    // Opening while blocked must defer the read until blocked clears.
    revoked = false;
    const getsBeforeBlockedMount = sessionGetCalls;
    const blockedView = mount(SessionsDialog, makeProps(true));
    try {
      await blockedView.flush();
      assert.equal(sessionGetCalls, getsBeforeBlockedMount);
      blockedView.rerender(makeProps(false));
      await blockedView.waitFor(() => blockedView.text().includes("Đang mở"));
      assert.equal(sessionGetCalls, getsBeforeBlockedMount + 1);
    } finally {
      blockedView.unmount();
    }
  } finally {
    session.clear();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("N1: create account dialog lower-cases login, defaults role to recruiter, validates known patterns clearly, and shows local sign-in success copy", async () => {
  const { StaffAccounts } = loadTsxModule(
    "apps/desktop/src/accounts/workspace.tsx",
  );
  const { AccountEditorDialog, validateAccountForm } = loadTsxModule(
    "apps/desktop/src/accounts/editor-dialog.tsx",
  );
  const { LOGIN_NAME_PATTERN, STAFF_LOGIN_PATTERN } = loadTsxModule(
    "apps/desktop/src/companies/access.ts",
  );
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "quantri",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const makeMeta = (login_pattern) => ({
    identity,
    permissions: ["staff.manage"],
    assignable_roles: [
      { value: "admin", label: "Quản trị viên" },
      { value: "recruiter", label: "Nhân viên tuyển dụng" },
    ],
    constraints: {
      password_min_characters: 15,
      password_max_characters: 128,
      login_min_characters: 1,
      login_max_characters: 64,
      login_pattern,
      page_size: 50,
      staff_limit: 200,
    },
  });

  // Known patterns (both /staff/v1/access pattern and LOGIN_NAME_PATTERN.source) show the clear Vietnamese rule.
  for (const pattern of [STAFF_LOGIN_PATTERN, LOGIN_NAME_PATTERN.source]) {
    const err = validateAccountForm(
      {
        kind: "create",
        login: "Nguyễn Lan",
        role: "recruiter",
        displayName: "",
      },
      makeMeta(pattern),
      "SYNTHETIC mật khẩu dài 15",
      false,
    );
    assert.equal(
      err?.formError,
      "Tên đăng nhập 1–64 ký tự, chỉ dùng chữ thường không dấu, số, . _ - và bắt đầu bằng chữ hoặc số.",
    );
  }
  // Any unknown server pattern keeps the previous message.
  const customErr = validateAccountForm(
    { kind: "create", login: "Lan.1", role: "recruiter", displayName: "" },
    makeMeta("^[a-z]+$"),
    "SYNTHETIC mật khẩu dài 15",
    false,
  );
  assert.equal(
    customErr?.formError,
    "Tên đăng nhập từ 1 đến 64 ký tự, đúng định dạng quy định.",
  );

  // Edit mode removes "Đang sửa phiên bản …" while keeping the rights check note.
  const noop = () => {};
  const editView = mount(AccountEditorDialog, {
    editor: {
      kind: "edit",
      base: {
        user_id: randomUUID(),
        login_name: "lan.nguyen",
        display_name: "Nguyễn Lan",
        role: "recruiter",
        active: true,
        revision: 4,
      },
      role: "recruiter",
      active: true,
      displayName: "Nguyễn Lan",
    },
    access: makeMeta(STAFF_LOGIN_PATTERN),
    own: false,
    locked: false,
    blocked: false,
    stale: false,
    password: "",
    visible: false,
    nameProblem: "",
    formError: "",
    conflict: false,
    confirmedDisable: false,
    command: null,
    reading: false,
    error: "",
    more: false,
    latest: undefined,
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
    assert.equal(
      editView.find((n) => n.type === "form")?.props.noValidate,
      true,
    );
    assert.equal(editView.text().includes("Đang sửa phiên bản"), false);
    assert.ok(editView.text().includes("Cho phép đăng nhập"));
    assert.equal(editView.text().includes("Tài khoản hoạt động"), false);
    assert.ok(
      editView
        .text()
        .includes("Đổi vai trò hoặc trạng thái sẽ đăng xuất người này."),
    );
  } finally {
    editView.unmount();
  }

  // Mounted create flow: defaults role to recruiter, lower-cases login, shows updated help & create success text.
  const createdBodies = [];
  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      response.setHeader("Content-Type", "application/json");
      if (request.method === "GET" && request.url === "/staff/v1/access") {
        response.end(JSON.stringify(makeMeta(STAFF_LOGIN_PATTERN)));
        return;
      }
      if (request.method === "GET" && request.url === "/staff/v1/users") {
        response.end(
          JSON.stringify([
            {
              user_id: identity.user_id,
              login_name: "quantri",
              role: "admin",
              active: true,
              revision: 1,
              display_name: "Quản trị",
              signed_in: true,
              last_sign_in_at: "2026-12-26T08:00:00Z",
            },
          ]),
        );
        return;
      }
      if (request.method === "POST" && request.url === "/staff/v1/users") {
        const body = JSON.parse(raw);
        createdBodies.push(body);
        response.end(
          JSON.stringify({
            user_id: randomUUID(),
            login_name: body.login_name,
            role: body.role,
            active: true,
            revision: 1,
            display_name: body.display_name ?? null,
          }),
        );
        return;
      }
      response.statusCode = 404;
      response.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-n1-create",
    mode: "standalone",
    origin: `http://127.0.0.1:${server.address().port}`,
    timeoutMs: 1000,
  });
  assert.equal(
    session.accept(session.ticket(), { token: "synthetic-n1", identity }),
    true,
  );
  const view = mount(StaffAccounts, {
    session,
    blocked: false,
    recheckMs: 60_000,
  });
  try {
    await view.waitFor(() => view.text().includes("quantri"));
    view
      .find((n) => n.type === "button" && n.text() === "Thêm tài khoản")
      .props.onClick();
    await view.flush();

    const dialogText = view.text();
    assert.ok(
      dialogText.includes("Viết liền, chữ thường không dấu. Ví dụ: lan.nguyen"),
    );
    assert.ok(
      dialogText.includes(
        "Tên đồng nghiệp nhìn thấy. Để trống thì dùng tên đăng nhập.",
      ),
    );
    assert.ok(
      dialogText.includes(
        "Từ 15 đến 128 ký tự. Bạn tự báo mật khẩu này cho nhân viên.",
      ),
    );

    // Typed uppercase login is automatically lower-cased; role defaults to recruiter without touching the select.
    view
      .findAll((n) => n.type === "input")[0]
      .props.onChange({ target: { value: "Lan.Nguyen" } });
    view
      .findAll((n) => n.type === "input")[2]
      .props.onChange({ target: { value: "SYNTHETIC mật khẩu mới 15" } });
    await view.flush();
    assert.equal(
      view.findAll((n) => n.type === "input")[0].props.value,
      "lan.nguyen",
    );

    view.find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    await view.waitFor(() =>
      view
        .text()
        .includes("Đã tạo tài khoản. Nhân viên đăng nhập trên máy này."),
    );
    assert.deepEqual(createdBodies, [
      {
        display_name: null,
        login_name: "lan.nguyen",
        role: "recruiter",
        password: "SYNTHETIC mật khẩu mới 15",
      },
    ]);
  } finally {
    view.unmount();
    session.clear();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("2/khung-2: closing AccountDialog moves focus to screen h1 when opener is disabled after 503 uncertain or blocked", async () => {
  const { StaffAccounts } = loadTsxModule(
    "apps/desktop/src/accounts/workspace.tsx",
  );
  const { STAFF_LOGIN_PATTERN } = loadTsxModule(
    "apps/desktop/src/companies/access.ts",
  );
  const h = HarnessReact.createElement;
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "quantri",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const accessPayload = {
    identity,
    permissions: ["staff.manage"],
    assignable_roles: [
      { value: "admin", label: "Quản trị viên" },
      { value: "recruiter", label: "Nhân viên tuyển dụng" },
    ],
    constraints: {
      password_min_characters: 15,
      password_max_characters: 128,
      login_min_characters: 1,
      login_max_characters: 64,
      login_pattern: STAFF_LOGIN_PATTERN,
      page_size: 50,
      staff_limit: 200,
    },
  };
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.setHeader("Content-Type", "application/json");
      if (request.method === "GET" && request.url === "/staff/v1/access") {
        response.end(JSON.stringify(accessPayload));
        return;
      }
      if (request.method === "GET" && request.url === "/staff/v1/users") {
        response.end(
          JSON.stringify([
            {
              user_id: identity.user_id,
              login_name: "quantri",
              role: "admin",
              active: true,
              revision: 1,
              display_name: "Quản trị",
              signed_in: true,
              last_sign_in_at: "2026-12-26T08:00:00Z",
            },
          ]),
        );
        return;
      }
      if (request.method === "POST" && request.url === "/staff/v1/users") {
        response.statusCode = 503;
        response.end(JSON.stringify({ code: "DATABASE_UNAVAILABLE" }));
        return;
      }
      response.statusCode = 404;
      response.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  function Host({ session, blocked }) {
    return h(
      "main",
      null,
      h("h1", { tabIndex: -1 }, "Cài đặt"),
      h(StaffAccounts, { session, blocked, recheckMs: 60_000 }),
    );
  }

  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-khung-2",
    mode: "standalone",
    origin: `http://127.0.0.1:${server.address().port}`,
    timeoutMs: 1000,
  });
  assert.equal(
    session.accept(session.ticket(), { token: "synthetic-khung-2", identity }),
    true,
  );

  // Scenario A: blocked becomes true while dialog is open -> closing moves focus to h1.
  const viewBlocked = mount(Host, { session, blocked: false });
  const prevQueryBlocked = globalThis.document.querySelector;
  globalThis.document.querySelector = (selector) =>
    selector === "main h1" || selector === "h1"
      ? viewBlocked.find((n) => n.type === "h1")
      : null;
  try {
    await viewBlocked.waitFor(() => viewBlocked.text().includes("quantri"));
    const opener = viewBlocked.find(
      (n) => n.type === "button" && n.text() === "Thêm tài khoản",
    );
    assert.ok(opener);
    opener.focus();
    opener.props.onClick();
    await viewBlocked.flush();
    assert.ok(viewBlocked.find((n) => n.props.role === "dialog"));

    viewBlocked.rerender({ session, blocked: true });
    await viewBlocked.flush();
    assert.equal(
      viewBlocked.find(
        (n) => n.type === "button" && n.text() === "Thêm tài khoản",
      )?.props.disabled,
      true,
    );
    const closeBtn = viewBlocked
      .find((n) => n.props.role === "dialog")
      .find((n) => n.type === "button" && n.text() === "Đóng");
    assert.ok(closeBtn);
    closeBtn.focus();
    closeBtn.props.onClick();
    await viewBlocked.flush();
    assert.equal(
      viewBlocked.find((n) => n.props.role === "dialog"),
      null,
    );
    assert.equal(
      globalThis.document.activeElement,
      viewBlocked.find((n) => n.type === "h1"),
    );
  } finally {
    globalThis.document.querySelector = prevQueryBlocked;
    viewBlocked.unmount();
  }

  // Scenario B: 503 uncertain disables opener -> closing moves focus to h1.
  const viewUncertain = mount(Host, { session, blocked: false });
  const prevQueryUncertain = globalThis.document.querySelector;
  globalThis.document.querySelector = (selector) =>
    selector === "main h1" || selector === "h1"
      ? viewUncertain.find((n) => n.type === "h1")
      : null;
  try {
    await viewUncertain.waitFor(() => viewUncertain.text().includes("quantri"));
    const opener = viewUncertain.find(
      (n) => n.type === "button" && n.text() === "Thêm tài khoản",
    );
    assert.ok(opener);
    opener.focus();
    opener.props.onClick();
    await viewUncertain.flush();

    const inputs = viewUncertain.findAll((n) => n.type === "input");
    inputs[0].props.onChange({ target: { value: "lan.nguyen" } });
    inputs[2].props.onChange({
      target: { value: "SYNTHETIC mật khẩu mới 15" },
    });
    await viewUncertain.flush();
    viewUncertain
      .find((n) => n.type === "form")
      .props.onSubmit({ preventDefault() {} });
    await viewUncertain.flush();
    await viewUncertain.waitFor(
      () =>
        viewUncertain.find((n) => n.type === "form")?.props["aria-busy"] ===
          false &&
        viewUncertain.find(
          (n) => n.type === "button" && n.text() === "Thêm tài khoản",
        )?.props.disabled === true,
    );
    const closeBtn = viewUncertain
      .find((n) => n.props.role === "dialog")
      .find((n) => n.type === "button" && n.text() === "Đóng");
    assert.ok(closeBtn);
    closeBtn.focus();
    closeBtn.props.onClick();
    await viewUncertain.flush();
    assert.equal(
      viewUncertain.find((n) => n.props.role === "dialog"),
      null,
    );
    assert.equal(
      globalThis.document.activeElement,
      viewUncertain.find((n) => n.type === "h1"),
    );
  } finally {
    globalThis.document.querySelector = prevQueryUncertain;
    viewUncertain.unmount();
    session.clear();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("StaffAccounts shows four sign-in statuses and reloads the list after revoking sessions or resetting a password", async () => {
  const { StaffAccounts } = loadTsxModule(
    "apps/desktop/src/accounts/workspace.tsx",
  );
  const { STAFF_LOGIN_PATTERN } = loadTsxModule(
    "apps/desktop/src/companies/access.ts",
  );
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "quantri",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const lanId = randomUUID();
  const minhId = randomUUID();
  const hoaId = randomUUID();
  const cuongId = randomUUID();
  const sessionId = randomUUID();
  const adminTime = "2026-12-26T08:00:00Z";
  const lanTime = "2026-12-26T09:15:00Z";
  const minhTime = "2026-12-24T10:30:00Z";
  const cuongTime = "2026-12-23T07:00:00Z";
  let lanSignedIn = true;
  let lanRevision = 3;
  let usersGetCalls = 0;

  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      response.setHeader("Content-Type", "application/json");
      if (request.method === "GET" && request.url === "/staff/v1/access") {
        response.end(
          JSON.stringify({
            identity,
            permissions: ["staff.manage"],
            assignable_roles: [
              { value: "admin", label: "Quản trị viên" },
              { value: "recruiter", label: "Nhân viên tuyển dụng" },
            ],
            constraints: {
              password_min_characters: 15,
              password_max_characters: 128,
              login_min_characters: 1,
              login_max_characters: 64,
              login_pattern: STAFF_LOGIN_PATTERN,
              page_size: 50,
              staff_limit: 200,
            },
          }),
        );
        return;
      }
      if (request.method === "GET" && request.url === "/staff/v1/users") {
        usersGetCalls += 1;
        response.end(
          JSON.stringify([
            {
              user_id: identity.user_id,
              login_name: "quantri",
              role: "admin",
              active: true,
              revision: 1,
              display_name: "Quản trị",
              signed_in: true,
              last_sign_in_at: adminTime,
            },
            {
              user_id: lanId,
              login_name: "lan.nguyen",
              role: "recruiter",
              active: true,
              revision: lanRevision,
              display_name: "Nguyễn Lan",
              signed_in: lanSignedIn,
              last_sign_in_at: lanTime,
            },
            {
              user_id: minhId,
              login_name: "minh.tran",
              role: "recruiter",
              active: true,
              revision: 2,
              display_name: "Trần Minh",
              signed_in: false,
              last_sign_in_at: minhTime,
            },
            {
              user_id: hoaId,
              login_name: "hoa.le",
              role: "recruiter",
              active: true,
              revision: 1,
              display_name: "Lê Hoa",
              signed_in: false,
              last_sign_in_at: null,
            },
            {
              user_id: cuongId,
              login_name: "cuong.pham",
              role: "recruiter",
              active: false,
              revision: 4,
              display_name: "Phạm Cường",
              signed_in: false,
              last_sign_in_at: cuongTime,
            },
          ]),
        );
        return;
      }
      if (
        request.method === "GET" &&
        request.url === `/staff/v1/users/${lanId}/sessions`
      ) {
        response.end(
          JSON.stringify({
            user_id: lanId,
            as_of: "2026-12-26T09:30:00Z",
            sessions: [
              {
                session_id: sessionId,
                created_at: lanTime,
                expires_at: "2026-12-26T21:15:00Z",
                state: lanSignedIn ? "active" : "ended",
                end_reason: lanSignedIn ? null : "revoked",
                ended_at: lanSignedIn ? null : "2026-12-26T09:20:00Z",
                current: false,
              },
            ],
          }),
        );
        return;
      }
      if (request.method === "POST" && request.url === "/auth/v1/revoke") {
        assert.deepEqual(JSON.parse(raw), { session_id: sessionId });
        lanSignedIn = false;
        response.end(JSON.stringify({ committed: true }));
        return;
      }
      if (
        request.method === "POST" &&
        request.url === `/staff/v1/users/${lanId}/sessions/revoke`
      ) {
        lanSignedIn = false;
        response.end(JSON.stringify({ user_id: lanId, revoked: 1 }));
        return;
      }
      if (
        request.method === "POST" &&
        request.url === `/staff/v1/users/${lanId}/password`
      ) {
        lanSignedIn = false;
        lanRevision += 1;
        response.end(
          JSON.stringify({
            user_id: lanId,
            login_name: "lan.nguyen",
            role: "recruiter",
            active: true,
            revision: lanRevision,
            display_name: "Nguyễn Lan",
          }),
        );
        return;
      }
      response.statusCode = 404;
      response.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-four-statuses",
    mode: "standalone",
    origin: `http://127.0.0.1:${server.address().port}`,
    timeoutMs: 1000,
  });
  assert.equal(
    session.accept(session.ticket(), { token: "synthetic-statuses", identity }),
    true,
  );
  const view = mount(StaffAccounts, {
    session,
    blocked: false,
    recheckMs: 60_000,
  });
  const rowFor = (login) =>
    view
      .findAll((n) => n.type === "tr")
      .find((row) => row.text().includes(login));
  const statusBadge = (row, label) =>
    row.find((n) => n.props["data-slot"] === "cv-badge" && n.text() === label);
  try {
    await view.waitFor(() => view.text().includes("cuong.pham"));
    assert.equal(view.text().includes("Đang hoạt động"), false);

    // 1. Signed in
    const lanRow = rowFor("lan.nguyen");
    assert.equal(
      statusBadge(lanRow, "Đang đăng nhập")?.props["data-variant"],
      "success",
    );
    assert.equal(
      lanRow.find((n) => n.type === "small")?.text(),
      `Từ ${formatTimestamp(lanTime)}`,
    );

    // 2. Signed out (with last_sign_in_at in the 7-day window)
    const minhRow = rowFor("minh.tran");
    assert.equal(
      statusBadge(minhRow, "Đã đăng xuất")?.props["data-variant"],
      "secondary",
    );
    assert.equal(
      minhRow.find((n) => n.type === "small")?.text(),
      `Lần gần nhất ${formatTimestamp(minhTime)}`,
    );

    // 3. Never signed in within 7 days
    const hoaRow = rowFor("hoa.le");
    assert.equal(
      statusBadge(hoaRow, "Chưa đăng nhập")?.props["data-variant"],
      "secondary",
    );
    assert.equal(
      hoaRow.find((n) => n.type === "small")?.text(),
      "Không có lần nào trong 7 ngày qua",
    );

    // 4. Disabled (no subtitle)
    const cuongRow = rowFor("cuong.pham");
    assert.equal(
      statusBadge(cuongRow, "Đã vô hiệu hóa")?.props["data-variant"],
      "destructive",
    );
    assert.equal(
      cuongRow.find((n) => n.type === "small"),
      null,
    );

    // Revoking one session inside SessionsDialog reloads the directory list.
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.props["aria-label"] === "Xem các lần đăng nhập của Nguyễn Lan",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("Đăng xuất lần này"));
    const beforeRevokeOne = usersGetCalls;
    view
      .find((n) => n.type === "button" && n.text() === "Đăng xuất lần này")
      .props.onClick();
    await view.waitFor(
      () =>
        usersGetCalls > beforeRevokeOne &&
        rowFor("lan.nguyen")?.text().includes("Đã đăng xuất"),
    );
    assert.equal(
      rowFor("lan.nguyen")
        .find((n) => n.type === "small")
        ?.text(),
      `Lần gần nhất ${formatTimestamp(lanTime)}`,
    );
    view
      .find((n) => n.type === "button" && n.text() === "Đóng")
      .props.onClick();
    await view.flush();

    // Revoking all sessions inside SessionsDialog also reloads the directory list.
    lanSignedIn = true;
    view
      .find((n) => n.type === "button" && n.text() === "Tải lại danh sách")
      .props.onClick();
    await view.waitFor(() =>
      rowFor("lan.nguyen")?.text().includes("Đang đăng nhập"),
    );
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.props["aria-label"] === "Xem các lần đăng nhập của Nguyễn Lan",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("Đăng xuất khỏi mọi nơi"));
    view
      .find((n) => n.type === "button" && n.text() === "Đăng xuất khỏi mọi nơi")
      .props.onClick();
    await view.flush();
    const beforeRevokeAll = usersGetCalls;
    view
      .find((n) => n.type === "button" && n.text() === "Đăng xuất khỏi mọi nơi")
      .props.onClick();
    await view.waitFor(
      () =>
        usersGetCalls > beforeRevokeAll &&
        view.text().includes("Đã đăng xuất 1 lần đăng nhập của Nguyễn Lan.") &&
        rowFor("lan.nguyen")?.text().includes("Đã đăng xuất"),
    );
    assert.equal(
      rowFor("lan.nguyen")
        .find((n) => n.type === "small")
        ?.text(),
      `Lần gần nhất ${formatTimestamp(lanTime)}`,
    );
    view
      .find((n) => n.type === "button" && n.text() === "Đóng")
      .props.onClick();
    await view.flush();

    // Resetting the password reloads the directory list and updates the row status.
    lanSignedIn = true;
    view
      .find((n) => n.type === "button" && n.text() === "Tải lại danh sách")
      .props.onClick();
    await view.waitFor(() =>
      rowFor("lan.nguyen")?.text().includes("Đang đăng nhập"),
    );
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.props["aria-label"] === "Đặt lại mật khẩu cho Nguyễn Lan",
      )
      .props.onClick();
    await view.flush();
    const resetInputs = view.findAll((n) => n.type === "input");
    resetInputs[0].props.onChange({
      target: { value: "SYNTHETIC mật khẩu đặt lại 99" },
    });
    resetInputs[1].props.onChange({
      target: { value: "SYNTHETIC mật khẩu đặt lại 99" },
    });
    await view.flush();
    const beforeReset = usersGetCalls;
    view.find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
    await view.waitFor(
      () =>
        usersGetCalls > beforeReset &&
        view.find((n) => n.props.role === "dialog") === null &&
        rowFor("lan.nguyen")?.text().includes("Đã đăng xuất"),
    );
    assert.equal(
      rowFor("lan.nguyen")
        .find((n) => n.type === "small")
        ?.text(),
      `Lần gần nhất ${formatTimestamp(lanTime)}`,
    );
  } finally {
    view.unmount();
    session.clear();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
