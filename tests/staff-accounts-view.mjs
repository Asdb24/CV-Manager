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
} from "../apps/desktop/src/accounts/view.ts";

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
const { AccountCommands } =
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
    "Mật khẩu cần từ 15 đến 128 ký tự hợp lệ.",
  );
  assert.equal(
    passwordProblem("x".repeat(129), "x".repeat(129), limits),
    "Mật khẩu cần từ 15 đến 128 ký tự hợp lệ.",
  );
  assert.equal(
    passwordProblem(`${good}\ud800`, `${good}\ud800`, limits),
    "Mật khẩu cần từ 15 đến 128 ký tự hợp lệ.",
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
    "Phiên bạn đang dùng",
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
      "account_changed",
      "replaced",
      "restore",
    ].map(endReasonLabel),
    [
      "Đăng xuất",
      "Đã thu hồi",
      "Đặt lại mật khẩu",
      "Đổi vai trò hoặc trạng thái",
      "Thay bằng phiên mới",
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
    "Đã đặt lại mật khẩu cho Nguyễn Lan. Mọi phiên của người này đã đóng.",
  );
  assert.equal(
    revokedText(2, "Nguyễn Lan"),
    "Đã thu hồi 2 phiên của Nguyễn Lan.",
  );
  assert.equal(
    revokedText(0, "Nguyễn Lan"),
    "Người này không có phiên nào đang mở.",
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
  assert.match(
    staffRefusalText(422, "PASSWORD_POLICY", "reset"),
    /chính sách/u,
  );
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
      "Chưa tải được danh sách phiên. Kiểm tra kết nối rồi chọn “Tải lại”.",
    );
  assert.deepEqual(revokeOneText(204), {
    text: "Đã thu hồi phiên.",
    alert: false,
  });
  assert.equal(revokeOneText(403).text, "Bạn chưa có quyền thu hồi phiên này.");
  assert.match(revokeOneText(null).text, /Chưa xác nhận/u);
  assert.match(revokeOneText(503).text, /Chưa xác nhận/u);
  assert.match(revokeOneText(409).text, /Chưa thu hồi được/u);
  assert.match(REVOKE_ALL_UNCERTAIN, /Thử lại thao tác/u);
});

test("the reset dialog says the administrator keeps knowing the password", () => {
  const recruiter = resetWarnings("recruiter");
  assert.equal(recruiter.length, 2);
  assert.match(recruiter[1], /chưa có chức năng tự đổi mật khẩu/u);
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
