// Pure validation, error mapping, loopback session/access integration, and React SSR tests for password change.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire, registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { MemorySessionState } from "../packages/api-client/src/session.ts";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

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
  DEFAULT_PASSWORD_LIMITS,
  PASSWORD_CHANGE_PROMPT,
  PASSWORD_CHANGE_RETAINED_CONFLICT,
  PASSWORD_CHANGE_SUCCESS,
  PASSWORD_CHANGE_UNCERTAIN,
  didMandatoryChangeComplete,
  passwordChangeErrorText,
  passwordChangeProblem,
  shouldAcceptMandatoryCompletion,
  submitPasswordChange,
} = await import("../apps/desktop/src/accounts/password-change.ts");
const { DesktopAccess } =
  await import("../apps/desktop/src/companies/access.ts");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ssrCache = new Map();

function resolveSsrTsFile(fromFilePath, specifier) {
  let base = null;
  if (specifier.startsWith(".")) {
    base = path.resolve(path.dirname(fromFilePath), specifier);
  } else if (specifier === "@cv/ui") {
    base = path.join(ROOT, "packages/ui/src/index.tsx");
  } else if (specifier.startsWith("@cv/ui/")) {
    base = path.join(
      ROOT,
      "packages/ui/src",
      specifier.slice("@cv/ui/".length),
    );
  } else if (specifier.startsWith("@cv/api-client/")) {
    base = path.join(
      ROOT,
      "packages/api-client/src",
      specifier.slice("@cv/api-client/".length),
    );
  }
  if (!base) return null;
  for (const candidate of [
    base,
    `${base}.tsx`,
    `${base}.ts`,
    path.join(base, "index.tsx"),
    path.join(base, "index.ts"),
  ]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function loadSsrModule(relOrAbsPath) {
  const absPath = path.isAbsolute(relOrAbsPath)
    ? relOrAbsPath
    : path.join(ROOT, relOrAbsPath);
  if (ssrCache.has(absPath)) return ssrCache.get(absPath).exports;
  const compiled = ts.transpileModule(readFileSync(absPath, "utf8"), {
    fileName: absPath,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const loaded = { exports: {} };
  ssrCache.set(absPath, loaded);
  const nodeRequire = createRequire(pathToFileURL(absPath));
  const customRequire = (specifier) => {
    if (specifier.endsWith(".css")) return {};
    const localFile = resolveSsrTsFile(absPath, specifier);
    if (localFile) return loadSsrModule(localFile);
    return nodeRequire(specifier);
  };
  new Function("require", "module", "exports", compiled)(
    customRequire,
    loaded,
    loaded.exports,
  );
  return loaded.exports;
}

function parseAttributes(tagOpenText) {
  const attrs = {};
  for (const match of tagOpenText.matchAll(/([\w:-]+)="([^"]*)"/gu)) {
    attrs[match[1].toLowerCase()] = match[2];
  }
  return attrs;
}

function findElements(html, tagName) {
  const pattern = new RegExp(`<${tagName}\\b([^>]*)>`, "gu");
  return [...html.matchAll(pattern)].map((match) => parseAttributes(match[1]));
}

test("passwordChangeProblem validates current, policy, control chars, difference and repeat", () => {
  const current = "SYNTHETIC mật khẩu hiện tại 01";
  const next = "SYNTHETIC mật khẩu mới hợp lệ 02";
  assert.equal(passwordChangeProblem(current, next, next), null);
  assert.equal(
    passwordChangeProblem("", next, next),
    "Nhập mật khẩu hiện tại.",
  );
  assert.match(
    passwordChangeProblem(current, "short", "short", DEFAULT_PASSWORD_LIMITS),
    /15 đến 128/u,
  );
  assert.match(
    passwordChangeProblem(current, "x".repeat(129), "x".repeat(129)),
    /15 đến 128/u,
  );
  assert.match(
    passwordChangeProblem(current, `${next}\u0007`, `${next}\u0007`),
    /ký tự điều khiển/u,
  );
  assert.match(
    passwordChangeProblem(current, `${next}\ud800`, `${next}\ud800`),
    /15 đến 128/u,
  );
  assert.equal(
    passwordChangeProblem(current, current, current),
    "Mật khẩu mới phải khác mật khẩu hiện tại.",
  );
  assert.equal(
    passwordChangeProblem(current, next, `${next}x`),
    "Hai mật khẩu chưa khớp.",
  );
  assert.equal(
    PASSWORD_CHANGE_PROMPT,
    "Quản trị viên vừa đặt lại mật khẩu của bạn. Hãy đặt mật khẩu mới để tiếp tục.",
  );
  assert.equal(
    PASSWORD_CHANGE_SUCCESS,
    "Đã đổi mật khẩu. Các phiên đăng nhập khác đã kết thúc.",
  );
});

test("passwordChangeProblem enforces exact Unicode code-point, control, surrogate, and current-length boundaries", () => {
  const validCurrent = "SYNTHETIC mật khẩu hiện tại 01";
  const validNext = "SYNTHETIC mật khẩu mới hợp lệ 02";

  // Emoji code-point boundaries (each emoji is 2 UTF-16 code units, 1 Unicode code point).
  assert.match(
    passwordChangeProblem(validCurrent, "😀".repeat(14), "😀".repeat(14)),
    /15 đến 128/u,
  );
  assert.equal(
    passwordChangeProblem(validCurrent, "😀".repeat(15), "😀".repeat(15)),
    null,
  );
  assert.equal(
    passwordChangeProblem(validCurrent, "😀".repeat(128), "😀".repeat(128)),
    null,
  );
  assert.match(
    passwordChangeProblem(validCurrent, "😀".repeat(129), "😀".repeat(129)),
    /15 đến 128/u,
  );

  // Control characters in next: C0 (\u0000, \u001f), DEL (\u007f), C1 (\u0085).
  for (const ch of ["\u0000", "\u001f", "\u007f", "\u0085"]) {
    const candidate = `${validNext}${ch}`;
    assert.match(
      passwordChangeProblem(validCurrent, candidate, candidate),
      /ký tự điều khiển/u,
      `control char U+${ch.codePointAt(0).toString(16)} must be rejected`,
    );
  }

  // Lone surrogate in both current and next.
  assert.equal(
    passwordChangeProblem(`${validCurrent}\ud800`, validNext, validNext),
    "Mật khẩu hiện tại không hợp lệ.",
  );
  assert.match(
    passwordChangeProblem(
      validCurrent,
      `${validNext}\ud800`,
      `${validNext}\ud800`,
    ),
    /15 đến 128/u,
  );

  // Current password length boundary: 1024 code points accepted, 1025 rejected (ASCII & emoji).
  assert.equal(
    passwordChangeProblem("a".repeat(1024), validNext, validNext),
    null,
  );
  assert.equal(
    passwordChangeProblem("a".repeat(1025), validNext, validNext),
    "Mật khẩu hiện tại không hợp lệ.",
  );
  assert.equal(
    passwordChangeProblem("😀".repeat(1024), validNext, validNext),
    null,
  );
  assert.equal(
    passwordChangeProblem("😀".repeat(1025), validNext, validNext),
    "Mật khẩu hiện tại không hợp lệ.",
  );
});

test("passwordChangeErrorText maps server error codes and statuses", () => {
  assert.equal(
    passwordChangeErrorText(403, "CURRENT_PASSWORD_INVALID"),
    "Mật khẩu hiện tại chưa đúng.",
  );
  assert.equal(
    passwordChangeErrorText(429, "PASSWORD_CHANGE_THROTTLED"),
    "Bạn đã thử đổi mật khẩu quá nhiều lần. Chờ một phút rồi thử lại.",
  );
  assert.equal(
    passwordChangeErrorText(403, "PASSWORD_CHANGE_THROTTLED"),
    "Bạn đã thử đổi mật khẩu quá nhiều lần. Chờ một phút rồi thử lại.",
  );
  assert.equal(
    passwordChangeErrorText(422, "PASSWORD_UNCHANGED"),
    "Mật khẩu mới phải khác mật khẩu hiện tại.",
  );
  assert.equal(
    passwordChangeErrorText(422, "PASSWORD_POLICY"),
    "Mật khẩu mới chưa đúng chính sách hiện tại. Kiểm tra độ dài và bỏ ký tự điều khiển.",
  );
  assert.equal(
    passwordChangeErrorText(422, "INPUT_INVALID"),
    "Kiểm tra lại mật khẩu đã nhập rồi thử lại.",
  );
  assert.equal(
    passwordChangeErrorText(409, "IDEMPOTENCY_CONFLICT"),
    "Yêu cầu đổi mật khẩu bị xung đột. Thử lại để tiếp tục.",
  );
  assert.match(passwordChangeErrorText(401, "AUTH_REQUIRED"), /Đăng nhập lại/u);
  assert.match(passwordChangeErrorText(503, null), /Chưa xác nhận được/u);
  assert.match(passwordChangeErrorText(null, null), /Chưa xác nhận được/u);
});

async function passwordServer(run, { required = true } = {}) {
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-recruiter",
    role: "recruiter",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    password_change_required: required,
  };
  let liveIdentity = { ...identity };
  const seen = [];
  const answers = [];
  let stored = null;
  const persistence = {
    read: () => stored,
    write: (value) => {
      stored = value;
    },
    remove: () => {
      stored = null;
    },
  };
  let holdPasswordGate = null;
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      seen.push({
        method: request.method,
        url: request.url,
        auth: request.headers.authorization ?? null,
        key: request.headers["idempotency-key"] ?? null,
        body: text ? JSON.parse(text) : null,
      });
      if (request.url === "/auth/v1/session") {
        response.statusCode = 200;
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify(liveIdentity));
        return;
      }
      const respond = () => {
        if (response.destroyed || response.writableEnded) return;
        const next = answers.shift();
        if (next === "drop") {
          response.destroy();
          return;
        }
        const [status, body] = next ?? [500, { code: "UNEXPECTED" }];
        response.statusCode = status;
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify(body));
      };
      if (request.url === "/auth/v1/password" && holdPasswordGate) {
        const gate = holdPasswordGate;
        holdPasswordGate = null;
        gate.arrived();
        gate.promise.then(respond, respond);
        return;
      }
      respond();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const context = {
    instanceId: identity.instance_id,
    realmKey: "synthetic-password-change",
    mode: "standalone",
    origin: `http://127.0.0.1:${server.address().port}`,
    timeoutMs: 1000,
  };
  const session = new MemorySessionState(context, persistence);
  const token = "synthetic-password-change-token";
  assert.equal(
    session.accept(session.ticket(), {
      token,
      identity,
      password_change_required: required,
    }),
    true,
  );
  try {
    await run({
      context,
      persistence,
      session,
      identity,
      token,
      seen,
      answers,
      getStored: () => (stored ? JSON.parse(stored) : null),
      setStored: (value) => {
        stored = JSON.stringify(value);
      },
      setLiveIdentity: (next) => {
        liveIdentity = next;
      },
      setHoldPasswordGate: (gate) => {
        holdPasswordGate = gate;
      },
    });
  } finally {
    session.clear();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("200 password change updates identity in place while preserving session and token", () =>
  passwordServer(
    async ({ session, identity, token, seen, answers, getStored }) => {
      const ticket = session.ticket();
      let notifications = 0;
      const unsub = session.subscribe(() => {
        notifications += 1;
      });
      const updated = { ...identity, password_change_required: false };
      answers.push([200, updated]);
      const outcome = await submitPasswordChange(
        session,
        "SYNTHETIC mật khẩu cũ hợp lệ",
        "SYNTHETIC mật khẩu mới hợp lệ",
      );
      unsub();
      assert.deepEqual(outcome, { kind: "changed", identity: updated });
      assert.equal(session.isCurrent(ticket), true);
      assert.deepEqual(session.identity(), updated);
      assert.equal(notifications, 1);
      assert.deepEqual(getStored(), {
        token,
        identity: updated,
        password_change_required: false,
      });
      assert.equal(seen.length, 1);
      assert.equal(seen[0].method, "POST");
      assert.equal(seen[0].url, "/auth/v1/password");
      assert.equal(seen[0].auth, `Bearer ${token}`);
      assert.match(seen[0].key, /^[0-9a-f-]{36}$/iu);
      assert.deepEqual(seen[0].body, {
        current_password: "SYNTHETIC mật khẩu cũ hợp lệ",
        new_password: "SYNTHETIC mật khẩu mới hợp lệ",
      });
    },
  ));

test("403 CURRENT_PASSWORD_INVALID keeps session alive when /auth/v1/session confirms 200", () =>
  passwordServer(async ({ session, identity, seen, answers }) => {
    const ticket = session.ticket();
    answers.push([
      403,
      { code: "CURRENT_PASSWORD_INVALID", message: "Wrong password" },
    ]);
    const outcome = await submitPasswordChange(
      session,
      "SYNTHETIC mật khẩu sai",
      "SYNTHETIC mật khẩu mới hợp lệ",
    );
    assert.equal(outcome.kind, "rejected");
    assert.equal(outcome.status, 403);
    assert.equal(outcome.code, "CURRENT_PASSWORD_INVALID");
    assert.match(outcome.message, /hiện tại chưa đúng/u);
    assert.equal(session.isCurrent(ticket), true);
    assert.deepEqual(session.identity(), identity);
    assert.deepEqual(
      seen.map((call) => `${call.method} ${call.url}`),
      ["POST /auth/v1/password", "GET /auth/v1/session"],
    );
  }));

test("403 PASSWORD_CHANGE_THROTTLED, 409 IDEMPOTENCY_CONFLICT, and 422 INPUT_INVALID keep session alive with exact messages", () =>
  passwordServer(async ({ session, identity, answers }) => {
    const ticket = session.ticket();
    answers.push([
      403,
      { code: "PASSWORD_CHANGE_THROTTLED", message: "Too many attempts" },
    ]);
    const throttled = await submitPasswordChange(
      session,
      "SYNTHETIC mật khẩu cũ hợp lệ",
      "SYNTHETIC mật khẩu mới hợp lệ",
    );
    assert.deepEqual(throttled, {
      kind: "rejected",
      status: 403,
      code: "PASSWORD_CHANGE_THROTTLED",
      message:
        "Bạn đã thử đổi mật khẩu quá nhiều lần. Chờ một phút rồi thử lại.",
    });
    assert.equal(session.isCurrent(ticket), true);
    assert.deepEqual(session.identity(), identity);

    answers.push([
      409,
      { code: "IDEMPOTENCY_CONFLICT", message: "Different body" },
    ]);
    const conflict = await submitPasswordChange(
      session,
      "SYNTHETIC mật khẩu cũ hợp lệ",
      "SYNTHETIC mật khẩu mới hợp lệ",
    );
    assert.deepEqual(conflict, {
      kind: "rejected",
      status: 409,
      code: "IDEMPOTENCY_CONFLICT",
      message: "Yêu cầu đổi mật khẩu bị xung đột. Thử lại để tiếp tục.",
    });
    assert.equal(session.isCurrent(ticket), true);

    answers.push([422, { code: "INPUT_INVALID", message: "Malformed field" }]);
    const invalid = await submitPasswordChange(
      session,
      "SYNTHETIC mật khẩu cũ hợp lệ",
      "SYNTHETIC mật khẩu mới hợp lệ",
    );
    assert.deepEqual(invalid, {
      kind: "rejected",
      status: 422,
      code: "INPUT_INVALID",
      message: "Kiểm tra lại mật khẩu đã nhập rồi thử lại.",
    });
    assert.equal(session.isCurrent(ticket), true);
  }));

test("401 during submitPasswordChange clears session and returns rejected 401", () =>
  passwordServer(async ({ session, answers }) => {
    const ticket = session.ticket();
    answers.push([401, { code: "AUTH_DENIED", message: "Session expired" }]);
    const outcome = await submitPasswordChange(
      session,
      "SYNTHETIC mật khẩu cũ hợp lệ",
      "SYNTHETIC mật khẩu mới hợp lệ",
    );
    assert.equal(outcome.kind, "rejected");
    assert.equal(outcome.status, 401);
    assert.match(outcome.message, /Đăng nhập lại/u);
    assert.equal(session.identity(), undefined);
    assert.equal(session.isCurrent(ticket), false);
  }));

test("422 PASSWORD_POLICY returns rejected without clearing session", () =>
  passwordServer(async ({ session, identity, answers }) => {
    answers.push([422, { code: "PASSWORD_POLICY", message: "Too weak" }]);
    const outcome = await submitPasswordChange(
      session,
      "SYNTHETIC mật khẩu cũ hợp lệ",
      "SYNTHETIC mật khẩu mới hợp lệ",
    );
    assert.equal(outcome.kind, "rejected");
    assert.equal(outcome.status, 422);
    assert.equal(outcome.code, "PASSWORD_POLICY");
    assert.match(outcome.message, /chính sách hiện tại/u);
    assert.deepEqual(session.identity(), identity);
  }));

test("503 and dropped network return uncertain without throwing", () =>
  passwordServer(async ({ session, identity, answers }) => {
    answers.push([503, { code: "DATABASE_UNAVAILABLE" }]);
    const busy = await submitPasswordChange(
      session,
      "SYNTHETIC mật khẩu cũ hợp lệ",
      "SYNTHETIC mật khẩu mới hợp lệ",
    );
    assert.equal(busy.kind, "uncertain");
    assert.match(busy.message, /Chưa xác nhận được/u);

    answers.push("drop");
    const offline = await submitPasswordChange(
      session,
      "SYNTHETIC mật khẩu cũ hợp lệ",
      "SYNTHETIC mật khẩu mới hợp lệ",
    );
    assert.equal(offline.kind, "uncertain");
    assert.match(offline.message, /Chưa xác nhận được/u);
    assert.deepEqual(session.identity(), identity);
  }));

test("403 PASSWORD_CHANGE_REQUIRED on protected staff route persists flag flip and notifies subscribers", () =>
  passwordServer(
    async ({ session, identity, answers, getStored, setLiveIdentity }) => {
      assert.equal(session.identity().password_change_required, false);
      let notifications = 0;
      const unsub = session.subscribe(() => {
        notifications += 1;
      });
      setLiveIdentity({ ...identity, password_change_required: true });
      answers.push([
        403,
        {
          code: "PASSWORD_CHANGE_REQUIRED",
          message: "Password change required",
        },
      ]);
      const reply = await session.client().GET("/staff/v1/companies");
      assert.equal(reply.response.status, 403);
      assert.equal(reply.error.code, "PASSWORD_CHANGE_REQUIRED");
      assert.equal(session.identity().password_change_required, true);
      assert.equal(getStored().identity.password_change_required, true);
      assert.equal(getStored().password_change_required, true);
      assert.equal(notifications, 1);

      // Subsequent 403 with unchanged server flag must not spuriously re-notify.
      answers.push([
        403,
        {
          code: "PASSWORD_CHANGE_REQUIRED",
          message: "Password change required",
        },
      ]);
      const second = await session.client().GET("/staff/v1/companies");
      assert.equal(second.response.status, 403);
      assert.equal(notifications, 1);
      unsub();
    },
    { required: false },
  ));

test("session.restore() preserves password_change_required and syncs server flips across F5 reload", () =>
  passwordServer(
    async ({
      context,
      persistence,
      identity,
      token,
      getStored,
      setStored,
      setLiveIdentity,
    }) => {
      // Case 1: stored true, server true -> preserves true.
      const reloadedTrue = new MemorySessionState(context, persistence);
      assert.equal(await reloadedTrue.restore(), true);
      assert.equal(reloadedTrue.identity().password_change_required, true);
      assert.equal(getStored().identity.password_change_required, true);
      reloadedTrue.clear();

      // Case 2: stored false, server flipped to true -> syncs false -> true.
      const storedFalse = { ...identity, password_change_required: false };
      setStored({
        token,
        identity: storedFalse,
        password_change_required: false,
      });
      setLiveIdentity({ ...identity, password_change_required: true });
      const syncedTrue = new MemorySessionState(context, persistence);
      assert.equal(await syncedTrue.restore(), true);
      assert.equal(syncedTrue.identity().password_change_required, true);
      assert.equal(getStored().identity.password_change_required, true);
      assert.equal(getStored().password_change_required, true);
      syncedTrue.clear();
    },
    { required: true },
  ));

async function desktopAccessServer(run, { profile = "standalone", identity }) {
  const seen = [];
  let liveIdentity = { ...identity };
  let loginIdentity = { ...identity };
  let onDefaultsCalled = null;
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      seen.push({
        method: request.method,
        url: request.url,
        body: text ? JSON.parse(text) : null,
      });
      response.setHeader("Content-Type", "application/json");
      if (request.url === "/auth/v1/instance") {
        response.end(
          JSON.stringify({
            version: "auth-v1",
            instance_id: identity.instance_id,
            realm: "local",
            realm_key: "synthetic-desktop-pw",
            state: "initialized",
          }),
        );
      } else if (request.url === "/auth/v1/login") {
        response.end(
          JSON.stringify({
            token: "synthetic-desktop-token",
            identity: loginIdentity,
            ...(typeof loginIdentity.password_change_required === "boolean"
              ? {
                  password_change_required:
                    loginIdentity.password_change_required,
                }
              : {}),
          }),
        );
      } else if (request.url === "/auth/v1/session") {
        response.end(JSON.stringify(liveIdentity));
      } else if (request.url === "/auth/v1/password") {
        liveIdentity = { ...liveIdentity, password_change_required: false };
        response.end(JSON.stringify(liveIdentity));
      } else if (request.url === "/staff/v1/policies/defaults") {
        response.end(JSON.stringify({ created: 0, reused: 5 }));
        onDefaultsCalled?.();
      } else if (request.url === "/auth/v1/logout") {
        response.end(JSON.stringify({ committed: true }));
      } else {
        response.statusCode = 404;
        response.end("{}");
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const access = new DesktopAccess({
    profile,
    realm_key: "synthetic-desktop-pw",
    execution_mode: "standalone",
    api_origin: `http://127.0.0.1:${server.address().port}`,
    request_timeout_ms: 1000,
    company_ui: { session_recheck_ms: 60_000 },
  });
  try {
    await run({
      access,
      seen,
      setLiveIdentity: (next) => {
        liveIdentity = next;
      },
      setLoginIdentity: (next) => {
        loginIdentity = next;
      },
      waitForPoliciesDefaults: () =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error("Timed out waiting for /policies/defaults")),
            1500,
          );
          onDefaultsCalled = () => {
            clearTimeout(timer);
            resolve();
          };
        }),
    });
  } finally {
    access.dispose();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("standalone admin with password_change_required defers /staff/v1/policies/defaults until password change completes", async () => {
  const adminIdentity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-admin",
    role: "admin",
    expires_at: new Date(Date.now() + 120_000).toISOString(),
    password_change_required: true,
  };
  await desktopAccessServer(
    async ({ access, seen, waitForPoliciesDefaults }) => {
      await access.initialize();
      await access.login("synthetic-admin", "SYNTHETIC mật khẩu tạm thời 01");
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(access.snapshot().state, "active");
      assert.equal(access.snapshot().identity.password_change_required, true);
      assert.equal(
        seen.filter((call) => call.url === "/staff/v1/policies/defaults")
          .length,
        0,
        "must NOT call /staff/v1/policies/defaults while password_change_required is true",
      );

      const defaultsCalled = waitForPoliciesDefaults();
      const outcome = await submitPasswordChange(
        access.session,
        "SYNTHETIC mật khẩu tạm thời 01",
        "SYNTHETIC mật khẩu mới an toàn 02",
      );
      assert.equal(outcome.kind, "changed");
      await defaultsCalled;
      assert.equal(access.snapshot().identity.password_change_required, false);
      assert.equal(
        seen.filter((call) => call.url === "/staff/v1/policies/defaults")
          .length,
        1,
        "must call /staff/v1/policies/defaults once password change completes",
      );
    },
    { profile: "standalone", identity: adminIdentity },
  );
});

test("DesktopAccess.recheck() syncs password_change_required flips without clearing session and ignores false vs undefined", async () => {
  const baseIdentity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-recruiter",
    role: "recruiter",
    expires_at: new Date(Date.now() + 120_000).toISOString(),
  };
  await desktopAccessServer(
    async ({ access, setLiveIdentity }) => {
      await access.initialize();
      await access.login("synthetic-recruiter", "SYNTHETIC mật khẩu hợp lệ 01");
      const ticket = access.session.ticket();
      assert.equal(
        access.snapshot().identity.password_change_required,
        undefined,
      );

      // Server returns false while client had undefined -> no spurious updateIdentity / notify.
      setLiveIdentity({ ...baseIdentity, password_change_required: false });
      let sessionNotifies = 0;
      let accessNotifies = 0;
      const unsubSession = access.session.subscribe(() => {
        sessionNotifies += 1;
      });
      const unsubAccess = access.subscribe(() => {
        accessNotifies += 1;
      });
      assert.equal(await access.recheck(), true);
      assert.equal(sessionNotifies, 0);
      assert.equal(accessNotifies, 0);
      assert.equal(access.session.isCurrent(ticket), true);

      // Server flips false -> true -> updates identity in place without clearing session.
      setLiveIdentity({ ...baseIdentity, password_change_required: true });
      assert.equal(await access.recheck(), true);
      assert.equal(access.session.isCurrent(ticket), true);
      assert.equal(access.session.identity().password_change_required, true);
      assert.equal(access.snapshot().identity.password_change_required, true);
      assert.equal(sessionNotifies, 1);
      assert.equal(accessNotifies, 1);

      // Server flips true -> false -> updates identity in place without clearing session.
      setLiveIdentity({ ...baseIdentity, password_change_required: false });
      assert.equal(await access.recheck(), true);
      assert.equal(access.session.isCurrent(ticket), true);
      assert.equal(access.session.identity().password_change_required, false);
      assert.equal(access.snapshot().identity.password_change_required, false);
      assert.equal(sessionNotifies, 2);
      assert.equal(accessNotifies, 2);

      unsubSession();
      unsubAccess();
    },
    { profile: "test", identity: baseIdentity },
  );
});

test("SSR renders PasswordChangeScreen and PasswordChangeDialog with bound labels, autocomplete, single prompt, and buttons", () => {
  const { PasswordChangeScreen } = loadSsrModule(
    "apps/desktop/src/accounts/password-change-form.tsx",
  );
  const dummySession = new MemorySessionState({
    instanceId: randomUUID(),
    realmKey: "synthetic-ssr",
    mode: "standalone",
    origin: "http://127.0.0.1:19999",
    timeoutMs: 1000,
  });

  const screenHtml = renderToStaticMarkup(
    React.createElement(PasswordChangeScreen, {
      session: dummySession,
      onCompleted: () => {},
      onLogout: () => {},
    }),
  );
  const screenInputs = findElements(screenHtml, "input");
  const screenLabels = findElements(screenHtml, "label");
  assert.equal(screenInputs.length, 3);
  assert.equal(screenLabels.length, 3);
  for (const input of screenInputs) {
    assert.ok(input.id, "every input must have an id");
    assert.ok(
      screenLabels.some((label) => label.for === input.id),
      `input ${input.id} must have a matching <label for="...">`,
    );
  }
  assert.deepEqual(
    screenInputs.map((input) => input.autocomplete),
    ["current-password", "new-password", "new-password"],
  );
  assert.equal(
    screenHtml.split(PASSWORD_CHANGE_PROMPT).length - 1,
    1,
    "PASSWORD_CHANGE_PROMPT must appear exactly once in PasswordChangeScreen",
  );
  assert.match(screenHtml, /<h1\b[^>]*>Đổi mật khẩu<\/h1>/u);
  assert.match(screenHtml, /<h2\b[^>]*>Đặt mật khẩu mới<\/h2>/u);
  assert.ok(
    screenHtml.includes("Các lần đăng nhập khác sẽ tự động đăng xuất."),
  );
  assert.match(
    screenHtml,
    /<button\b[^>]*type="button"[^>]*>Đăng xuất<\/button>/u,
  );
  assert.match(
    screenHtml,
    /<button\b[^>]*type="submit"[^>]*>Đổi mật khẩu<\/button>/u,
  );

  const { PasswordChangeDialog: MountedPasswordChangeDialog } = loadTsxModule(
    "apps/desktop/src/accounts/password-change-form.tsx",
  );
  const dialogView = mount(MountedPasswordChangeDialog, {
    session: dummySession,
    onCompleted: () => {},
    onClose: () => {},
  });
  try {
    const dialogNode = dialogView.find((n) => n.props.role === "dialog");
    assert.ok(dialogNode, "PasswordChangeDialog must render role=dialog");
    assert.equal(dialogNode.props["data-cv-screen"], "");
    assert.ok(
      dialogView
        .text()
        .includes("Sau khi đổi mật khẩu, các lần đăng nhập khác sẽ đăng xuất."),
    );
    const dialogInputs = dialogView.findAll((n) => n.type === "input");
    const dialogLabels = dialogView.findAll((n) => n.type === "label");
    assert.equal(dialogInputs.length, 3);
    assert.equal(dialogLabels.length, 3);
    for (const input of dialogInputs) {
      assert.ok(input.props.id, "every dialog input must have an id");
      assert.ok(
        dialogLabels.some((label) => label.props.htmlFor === input.props.id),
        `dialog input ${input.props.id} must have a matching <label htmlFor="...">`,
      );
    }
    assert.deepEqual(
      dialogInputs.map((input) => input.props.autoComplete),
      ["current-password", "new-password", "new-password"],
    );
    assert.ok(
      dialogView.find(
        (n) =>
          n.type === "button" &&
          n.props.type === "button" &&
          n.text() === "Đóng",
      ),
    );
    assert.ok(
      dialogView.find(
        (n) =>
          n.type === "button" &&
          n.props.type === "submit" &&
          n.text() === "Đổi mật khẩu",
      ),
    );
  } finally {
    dialogView.unmount();
  }
});

async function fillAndSubmitPasswordForm(view, current, next, repeat = next) {
  const inputs = view.findAll((n) => n.type === "input");
  assert.equal(inputs.length, 3);
  inputs[0].props.onChange({ target: { value: current } });
  await view.flush();
  view
    .findAll((n) => n.type === "input")[1]
    .props.onChange({
      target: { value: next },
    });
  await view.flush();
  view
    .findAll((n) => n.type === "input")[2]
    .props.onChange({
      target: { value: repeat },
    });
  await view.flush();
  const submitButton = view.find(
    (n) => n.type === "button" && n.props.type === "submit",
  );
  assert.ok(submitButton);
  submitButton.focus();
  view.find((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
  await view.flush();
}

test("Item #3: mounted form retains Idempotency-Key across uncertain replies, maps retained 409 conflict, clears on rejected/changed/session switch", () =>
  passwordServer(async ({ context, session, identity, seen, answers }) => {
    const { PasswordChangeDialog } = loadTsxModule(
      "apps/desktop/src/accounts/password-change-form.tsx",
    );
    const oldPw = "SYNTHETIC mật khẩu cũ hợp lệ 01";
    const newPw = "SYNTHETIC mật khẩu mới an toàn 02";
    let completed = 0;
    const view = mount(PasswordChangeDialog, {
      session,
      onCompleted: () => {
        completed += 1;
      },
      onClose: () => {},
    });
    try {
      // 1. Dropped first reply -> inputs cleared immediately, alert shown.
      answers.push("drop");
      await fillAndSubmitPasswordForm(view, oldPw, newPw);
      await view.waitFor(
        () => view.find((n) => n.props.role === "alert") !== null,
      );
      const firstAlert = view.find((n) => n.props.role === "alert").text();
      for (const input of view.findAll((n) => n.type === "input")) {
        assert.equal(input.props.value, "");
      }

      // 2. Second submit after drop -> MUST reuse EXACT same Idempotency-Key; 503 keeps same key again.
      answers.push([503, { code: "DATABASE_UNAVAILABLE" }]);
      await fillAndSubmitPasswordForm(view, oldPw, newPw);
      await view.waitFor(
        () =>
          seen.length === 2 &&
          !view.find((n) => n.type === "form").props["aria-busy"],
      );
      assert.equal(
        seen[1].key,
        seen[0].key,
        "retry after uncertain must reuse exact Idempotency-Key",
      );
      assert.equal(firstAlert, PASSWORD_CHANGE_UNCERTAIN);
      assert.equal(
        view.find((n) => n.props.role === "alert").text(),
        PASSWORD_CHANGE_UNCERTAIN,
      );

      // 3. Third submit -> succeeds (uncertain -> uncertain -> changed) with same key and clears key.
      const updated = { ...identity, password_change_required: false };
      answers.push([200, updated]);
      await fillAndSubmitPasswordForm(view, oldPw, newPw);
      await view.waitFor(() => completed === 1);
      assert.equal(seen.length, 3);
      assert.equal(
        seen[2].key,
        seen[0].key,
        "repeated uncertain -> changed must reuse same Idempotency-Key",
      );

      // 4. After changed, next submit uses a fresh key; if uncertain -> 409 IDEMPOTENCY_CONFLICT -> retained conflict wording & clears key.
      answers.push("drop");
      await fillAndSubmitPasswordForm(view, newPw, `${newPw}x`);
      await view.waitFor(
        () =>
          seen.length === 4 &&
          !view.find((n) => n.type === "form").props["aria-busy"],
      );
      assert.notEqual(
        seen[3].key,
        seen[0].key,
        "submit after changed must generate fresh Idempotency-Key",
      );

      answers.push([409, { code: "IDEMPOTENCY_CONFLICT" }]);
      await fillAndSubmitPasswordForm(view, newPw, `${newPw}y`);
      await view.waitFor(
        () =>
          seen.length === 5 &&
          !view.find((n) => n.type === "form").props["aria-busy"],
      );
      assert.equal(seen[4].key, seen[3].key);
      assert.equal(
        view.find((n) => n.props.role === "alert").text(),
        PASSWORD_CHANGE_RETAINED_CONFLICT,
      );

      // 5. After rejected (409), next submit generates a fresh key.
      answers.push([403, { code: "CURRENT_PASSWORD_INVALID" }]);
      await fillAndSubmitPasswordForm(view, newPw, `${newPw}z`);
      await view.waitFor(
        () =>
          seen.length === 7 &&
          !view.find((n) => n.type === "form").props["aria-busy"],
      );
      const sixthPasswordCall = seen.filter(
        (c) => c.url === "/auth/v1/password",
      )[5];
      assert.notEqual(
        sixthPasswordCall.key,
        seen[3].key,
        "submit after rejected must generate fresh Idempotency-Key",
      );

      // 6. Changing session prop clears retained key.
      answers.push("drop");
      await fillAndSubmitPasswordForm(view, newPw, `${newPw}w`);
      await view.waitFor(
        () =>
          seen.filter((c) => c.url === "/auth/v1/password").length === 7 &&
          !view.find((n) => n.type === "form").props["aria-busy"],
      );
      const retainedBeforeSwitch = seen.filter(
        (c) => c.url === "/auth/v1/password",
      )[6].key;

      const nextSession = new MemorySessionState(context);
      const nextIdentity = { ...identity, session_id: randomUUID() };
      assert.equal(
        nextSession.accept(nextSession.ticket(), {
          token: "synthetic-second-session-token",
          identity: nextIdentity,
        }),
        true,
      );
      view.rerender({
        session: nextSession,
        onCompleted: () => {
          completed += 1;
        },
        onClose: () => {},
      });
      answers.push([200, { ...nextIdentity, password_change_required: false }]);
      await fillAndSubmitPasswordForm(view, newPw, `${newPw}q`);
      await view.waitFor(() => completed === 2);
      const afterSwitchKey = seen.filter(
        (c) => c.url === "/auth/v1/password",
      )[7].key;
      assert.notEqual(
        afterSwitchKey,
        retainedBeforeSwitch,
        "session prop change must clear retained Idempotency-Key",
      );
      nextSession.clear();
    } finally {
      view.unmount();
    }
  }));

test("Item #4: mandatory PasswordChangeScreen calls onCompleted even after synchronous unmount on session.updateIdentity", () =>
  passwordServer(async ({ session, identity, answers }) => {
    const { PasswordChangeScreen } = loadTsxModule(
      "apps/desktop/src/accounts/password-change-form.tsx",
    );
    const {
      createElement: h,
      useEffect: useHarnessEffect,
      useState: useHarnessState,
      useSyncExternalStore: useHarnessStore,
    } = HarnessReact;

    let version = 0;
    const subscribe = (listener) =>
      session.subscribe(() => {
        version += 1;
        listener();
      });
    const getSnapshot = () => version;
    const events = [];

    function TrackedScreen(props) {
      useHarnessEffect(() => {
        events.push("screen:mounted");
        return () => {
          events.push("screen:unmounted");
        };
      }, []);
      return h(PasswordChangeScreen, props);
    }

    function MandatoryShell({ liveSession }) {
      useHarnessStore(subscribe, getSnapshot);
      const [route, setRoute] = useHarnessState("login");
      const [notice, setNotice] = useHarnessState("");
      const liveId = liveSession.identity();
      const mandatorySessionId = liveId?.session_id ?? null;
      const required = Boolean(liveId?.password_change_required);
      if (required) {
        return h(TrackedScreen, {
          session: liveSession,
          onCompleted: () => {
            events.push("onCompleted");
            const currentId = liveSession.identity()?.session_id ?? null;
            if (
              shouldAcceptMandatoryCompletion(mandatorySessionId, currentId)
            ) {
              setNotice(PASSWORD_CHANGE_SUCCESS);
              setRoute("overview");
            }
          },
          onLogout: () => {},
        });
      }
      return h(
        "div",
        { "data-route": route },
        h("h1", null, route),
        notice ? h("p", { role: "status" }, notice) : null,
      );
    }

    const view = mount(MandatoryShell, { liveSession: session });
    try {
      assert.ok(view.find((n) => n.type === "form"));
      answers.push([200, { ...identity, password_change_required: false }]);
      await fillAndSubmitPasswordForm(
        view,
        "SYNTHETIC mật khẩu tạm thời 01",
        "SYNTHETIC mật khẩu mới an toàn 02",
      );
      await view.waitFor(() => view.find((n) => n.type === "form") === null);
      await view.flush();
      assert.deepEqual(
        events,
        ["screen:mounted", "screen:unmounted", "onCompleted"],
        "onCompleted must still run after PasswordChangeScreen unmounts on session.updateIdentity",
      );
      assert.equal(
        view.find((n) => n.props["data-route"] === "overview") !== null,
        true,
      );
      assert.equal(
        view.find((n) => n.props.role === "status")?.text(),
        PASSWORD_CHANGE_SUCCESS,
      );
    } finally {
      view.unmount();
    }
  }));

test("Item #5: submit button uses aria-disabled (no disabled), blocks double-submit, and restores focus to current password after rejected/uncertain", () =>
  passwordServer(async ({ session, seen, answers }) => {
    const { PasswordChangeDialog } = loadTsxModule(
      "apps/desktop/src/accounts/password-change-form.tsx",
    );
    const view = mount(PasswordChangeDialog, {
      session,
      onCompleted: () => {},
      onClose: () => {},
    });
    try {
      // 1. While pending, submit button has aria-disabled=true (and NOT disabled=true), and a second submit is ignored.
      answers.push([403, { code: "CURRENT_PASSWORD_INVALID" }]);
      const inputs = view.findAll((n) => n.type === "input");
      inputs[0].props.onChange({
        target: { value: "SYNTHETIC mật khẩu sai 01" },
      });
      await view.flush();
      view
        .findAll((n) => n.type === "input")[1]
        .props.onChange({
          target: { value: "SYNTHETIC mật khẩu mới hợp lệ 02" },
        });
      await view.flush();
      view
        .findAll((n) => n.type === "input")[2]
        .props.onChange({
          target: { value: "SYNTHETIC mật khẩu mới hợp lệ 02" },
        });
      await view.flush();
      const submitBtn = view.find(
        (n) => n.type === "button" && n.props.type === "submit",
      );
      submitBtn.focus();
      const form = view.find((n) => n.type === "form");
      form.props.onSubmit({ preventDefault() {} });
      await view.flush();

      const pendingBtn = view.find(
        (n) => n.type === "button" && n.props.type === "submit",
      );
      assert.equal(pendingBtn.props["aria-disabled"], true);
      assert.equal(pendingBtn.props.disabled, undefined);
      // Double-submit while pending must send zero extra requests.
      view
        .find((n) => n.type === "form")
        .props.onSubmit({
          preventDefault() {},
        });
      await view.flush();

      await view.waitFor(
        () => view.find((n) => n.props.role === "alert") !== null,
      );
      assert.equal(seen.filter((c) => c.url === "/auth/v1/password").length, 1);
      const currentAfterRejected = view.findAll((n) => n.type === "input")[0];
      assert.equal(currentAfterRejected.props.disabled, false);
      assert.equal(
        globalThis.document.activeElement,
        currentAfterRejected,
        "current password input must receive focus after rejected outcome",
      );

      // 2. Focus also restores after uncertain outcome (dropped connection).
      answers.push("drop");
      await fillAndSubmitPasswordForm(
        view,
        "SYNTHETIC mật khẩu cũ hợp lệ 01",
        "SYNTHETIC mật khẩu mới hợp lệ 02",
      );
      await view.waitFor(
        () =>
          view.find((n) => n.type === "form").props["aria-busy"] === false &&
          seen.filter((c) => c.url === "/auth/v1/password").length === 2,
      );
      const currentAfterUncertain = view.findAll((n) => n.type === "input")[0];
      assert.equal(currentAfterUncertain.props.disabled, false);
      assert.equal(
        globalThis.document.activeElement,
        currentAfterUncertain,
        "current password input must receive focus after uncertain outcome",
      );
    } finally {
      view.unmount();
    }
  }));

test("Item #3/#4/#5 super-hard boundaries: constants, shouldAcceptMandatoryCompletion guard, validation preserves retained key, and in-flight session switch isolation", () =>
  passwordServer(async ({ context, session, identity, seen, answers }) => {
    const { PasswordChangeDialog, PasswordChangeScreen } = loadTsxModule(
      "apps/desktop/src/accounts/password-change-form.tsx",
    );
    const { createElement: h, useState: useHarnessState } = HarnessReact;

    // 1. Exact exported constants and passwordChangeErrorText(retainedKey) matrix.
    assert.equal(
      PASSWORD_CHANGE_UNCERTAIN,
      "Chưa xác nhận được kết quả. Mật khẩu có thể đã được đổi. Nhập lại đúng các mật khẩu vừa rồi để kiểm tra.",
    );
    assert.equal(
      PASSWORD_CHANGE_RETAINED_CONFLICT,
      "Lần đổi trước đã có hiệu lực. Hãy đăng nhập bằng mật khẩu đã đặt ở lần đó.",
    );
    assert.equal(passwordChangeErrorText(503, null), PASSWORD_CHANGE_UNCERTAIN);
    assert.equal(
      passwordChangeErrorText(null, null),
      PASSWORD_CHANGE_UNCERTAIN,
    );
    assert.equal(
      passwordChangeErrorText(409, "IDEMPOTENCY_CONFLICT", false),
      "Yêu cầu đổi mật khẩu bị xung đột. Thử lại để tiếp tục.",
    );
    assert.equal(
      passwordChangeErrorText(409, "IDEMPOTENCY_CONFLICT", true),
      PASSWORD_CHANGE_RETAINED_CONFLICT,
    );

    // 2. shouldAcceptMandatoryCompletion pure matrix.
    assert.equal(shouldAcceptMandatoryCompletion(null, null), false);
    assert.equal(shouldAcceptMandatoryCompletion(null, "s1"), false);
    assert.equal(shouldAcceptMandatoryCompletion("s1", null), false);
    assert.equal(shouldAcceptMandatoryCompletion("s1", "s2"), false);
    assert.equal(shouldAcceptMandatoryCompletion("s1", "s1"), true);

    // 3. Parent completion guard ignores stale completion when session clears or switches to another session_id.
    const guardEvents = [];
    let guardNotice = "";
    let guardRoute = "login";
    const originalSessionId = identity.session_id;
    let activeSession = session;
    function GuardedShell() {
      const [, setTick] = useHarnessState(0);
      return h(PasswordChangeScreen, {
        session: activeSession,
        onCompleted: () => {
          guardEvents.push("called");
          if (
            !shouldAcceptMandatoryCompletion(
              originalSessionId,
              activeSession.identity()?.session_id ?? null,
            )
          ) {
            guardEvents.push("rejected");
            return;
          }
          guardNotice = PASSWORD_CHANGE_SUCCESS;
          guardRoute = "overview";
          setTick((n) => n + 1);
        },
        onLogout: () => {},
      });
    }
    const guarded = mount(GuardedShell, {});
    try {
      // Intercept session.updateIdentity to swap in a different session before .then() runs.
      const replacedSession = new MemorySessionState(context);
      const otherIdentity = {
        ...identity,
        session_id: randomUUID(),
        password_change_required: false,
      };
      assert.equal(
        replacedSession.accept(replacedSession.ticket(), {
          token: "synthetic-replaced-token",
          identity: otherIdentity,
        }),
        true,
      );
      const unsubSwap = session.subscribe(() => {
        activeSession = replacedSession;
      });
      answers.push([200, { ...identity, password_change_required: false }]);
      await fillAndSubmitPasswordForm(
        guarded,
        "SYNTHETIC mật khẩu tạm thời 01",
        "SYNTHETIC mật khẩu mới an toàn 02",
      );
      await guarded.waitFor(() => guardEvents.includes("rejected"));
      unsubSwap();
      replacedSession.clear();
      assert.deepEqual(guardEvents, ["called", "rejected"]);
      assert.equal(guardNotice, "");
      assert.equal(guardRoute, "login");
    } finally {
      guarded.unmount();
    }

    // 4. Client-side validation error after uncertain must NOT clear the retained key.
    const dialogView = mount(PasswordChangeDialog, {
      session,
      onCompleted: () => {},
      onClose: () => {},
    });
    try {
      const startCalls = seen.filter(
        (c) => c.url === "/auth/v1/password",
      ).length;
      answers.push("drop");
      await fillAndSubmitPasswordForm(
        dialogView,
        "SYNTHETIC mật khẩu cũ hợp lệ 01",
        "SYNTHETIC mật khẩu mới an toàn 02",
      );
      await dialogView.waitFor(
        () =>
          seen.filter((c) => c.url === "/auth/v1/password").length ===
            startCalls + 1 &&
          dialogView.find((n) => n.type === "form").props["aria-busy"] ===
            false,
      );
      const retainedKey = seen.filter((c) => c.url === "/auth/v1/password")[
        startCalls
      ].key;

      // Invalid client-side submit (too short) -> no network call, retained key preserved.
      await fillAndSubmitPasswordForm(
        dialogView,
        "SYNTHETIC mật khẩu cũ hợp lệ 01",
        "short",
      );
      assert.equal(
        seen.filter((c) => c.url === "/auth/v1/password").length,
        startCalls + 1,
      );

      // Next valid retry MUST still send the exact retained key!
      answers.push([200, { ...identity, password_change_required: false }]);
      await fillAndSubmitPasswordForm(
        dialogView,
        "SYNTHETIC mật khẩu cũ hợp lệ 01",
        "SYNTHETIC mật khẩu mới an toàn 02",
      );
      await dialogView.waitFor(
        () =>
          seen.filter((c) => c.url === "/auth/v1/password").length ===
            startCalls + 2 &&
          dialogView.find((n) => n.type === "form").props["aria-busy"] ===
            false,
      );
      const retryCall = seen.filter((c) => c.url === "/auth/v1/password")[
        startCalls + 1
      ];
      assert.equal(
        retryCall.key,
        retainedKey,
        "client-side validation error must not wipe retained Idempotency-Key",
      );

      // 5. In-flight uncertain response arriving AFTER session prop switches must NOT pollute new session's retryKeyRef.
      const thirdSession = new MemorySessionState(context);
      const thirdIdentity = {
        ...identity,
        session_id: randomUUID(),
        password_change_required: false,
      };
      assert.equal(
        thirdSession.accept(thirdSession.ticket(), {
          token: "synthetic-third-session-token",
          identity: thirdIdentity,
        }),
        true,
      );
      const beforeRaceCalls = seen.filter(
        (c) => c.url === "/auth/v1/password",
      ).length;
      answers.push("drop");
      await fillAndSubmitPasswordForm(
        dialogView,
        "SYNTHETIC mật khẩu cũ hợp lệ 01",
        "SYNTHETIC mật khẩu mới an toàn 03",
      );
      // Immediately switch session prop while request is in-flight.
      dialogView.rerender({
        session: thirdSession,
        onCompleted: () => {},
        onClose: () => {},
      });
      await dialogView.waitFor(
        () =>
          seen.filter((c) => c.url === "/auth/v1/password").length ===
            beforeRaceCalls + 1 &&
          dialogView.find((n) => n.type === "form").props["aria-busy"] ===
            false,
      );
      const oldSessionKey = seen.filter((c) => c.url === "/auth/v1/password")[
        beforeRaceCalls
      ].key;
      answers.push([200, thirdIdentity]);
      await fillAndSubmitPasswordForm(
        dialogView,
        "SYNTHETIC mật khẩu cũ hợp lệ 01",
        "SYNTHETIC mật khẩu mới an toàn 04",
      );
      await dialogView.waitFor(
        () =>
          seen.filter((c) => c.url === "/auth/v1/password").length ===
          beforeRaceCalls + 2,
      );
      const newSessionKey = seen.filter((c) => c.url === "/auth/v1/password")[
        beforeRaceCalls + 1
      ].key;
      assert.notEqual(
        newSessionKey,
        oldSessionKey,
        "stale in-flight uncertain reply must not leak Idempotency-Key into switched session",
      );
      thirdSession.clear();
    } finally {
      dialogView.unmount();
    }
  }));

test("Item #3/#4 singleton MemorySessionState reuse: clear+accept clears retryKeyRef and rejects stale in-flight completions", () =>
  passwordServer(
    async ({ session, identity, seen, answers, setHoldPasswordGate }) => {
      const { PasswordChangeDialog } = loadTsxModule(
        "apps/desktop/src/accounts/password-change-form.tsx",
      );
      let completed = 0;
      const view = mount(PasswordChangeDialog, {
        session,
        onCompleted: () => {
          completed += 1;
        },
        onClose: () => {},
      });
      try {
        // 1. User A gets uncertain on singleton session -> retains keyA.
        answers.push("drop");
        await fillAndSubmitPasswordForm(
          view,
          "SYNTHETIC mật khẩu user A cũ 01",
          "SYNTHETIC mật khẩu user A mới 02",
        );
        await view.waitFor(
          () =>
            seen.filter((c) => c.url === "/auth/v1/password").length === 1 &&
            view.find((n) => n.type === "form").props["aria-busy"] === false,
        );
        const keyA = seen.filter((c) => c.url === "/auth/v1/password")[0].key;

        // 2. Logout + login as User B on the EXACT SAME MemorySessionState instance (prevProps.session === nextProps.session).
        session.clear();
        const userB = {
          ...identity,
          user_id: randomUUID(),
          session_id: randomUUID(),
          login_name: "synthetic-user-b",
          password_change_required: false,
        };
        assert.equal(
          session.accept(session.ticket(), {
            token: "synthetic-user-b-token",
            identity: userB,
          }),
          true,
        );
        await view.flush();

        // User B submits -> must NOT reuse keyA!
        answers.push([200, userB]);
        await fillAndSubmitPasswordForm(
          view,
          "SYNTHETIC mật khẩu user B cũ 01",
          "SYNTHETIC mật khẩu user B mới 02",
        );
        await view.waitFor(() => completed === 1);
        const keyB = seen.filter((c) => c.url === "/auth/v1/password")[1].key;
        assert.notEqual(
          keyB,
          keyA,
          "session.clear()+accept() on singleton MemorySessionState must clear retained retryKeyRef",
        );

        // 3. Stale in-flight 200 on singleton session cleared+re-accepted mid-request must return rejected 401 and NEVER fire onCompleted.
        const userC = {
          ...identity,
          user_id: randomUUID(),
          session_id: randomUUID(),
          login_name: "synthetic-user-c",
          password_change_required: false,
        };
        answers.length = 0;
        answers.push([200, userB]);
        await fillAndSubmitPasswordForm(
          view,
          "SYNTHETIC mật khẩu user B cũ 02",
          "SYNTHETIC mật khẩu user B mới 03",
        );
        // Clear User B and accept User C while User B's POST is in-flight.
        session.clear();
        assert.equal(
          session.accept(session.ticket(), {
            token: "synthetic-user-c-token",
            identity: userC,
          }),
          true,
        );
        await view.waitFor(
          () =>
            view.find((n) => n.type === "form").props["aria-busy"] === false,
        );
        assert.equal(
          completed,
          1,
          "stale in-flight 200 after singleton clear+accept must never invoke onCompleted",
        );
        assert.equal(session.identity().session_id, userC.session_id);

        // 3b. Direct 200 where session.updateIdentity returns false (stale/mismatched session_id) must reject 401 and never call onCompleted.
        answers.length = 0;
        answers.push([200, { ...userC, session_id: randomUUID() }]);
        await fillAndSubmitPasswordForm(
          view,
          "SYNTHETIC mật khẩu user C cũ 00",
          "SYNTHETIC mật khẩu user C mới 00",
        );
        await view.waitFor(
          () =>
            view.find((n) => n.type === "form").props["aria-busy"] === false,
        );
        assert.equal(
          completed,
          1,
          "rejected updateIdentity must return 401 and never invoke onCompleted",
        );

        // 4. Stale in-flight uncertain on singleton session cleared+re-accepted mid-request must NOT pollute User D's retry key.
        const beforeRace = seen.filter(
          (c) => c.url === "/auth/v1/password",
        ).length;
        const userD = {
          ...identity,
          user_id: randomUUID(),
          session_id: randomUUID(),
          login_name: "synthetic-user-d",
          password_change_required: false,
        };
        let arrivedResolve;
        const arrived = new Promise((resolve) => {
          arrivedResolve = resolve;
        });
        let releaseResolve;
        const release = new Promise((resolve) => {
          releaseResolve = resolve;
        });
        setHoldPasswordGate({ arrived: arrivedResolve, promise: release });
        answers.length = 0;
        answers.push("drop");
        try {
          await fillAndSubmitPasswordForm(
            view,
            "SYNTHETIC mật khẩu user C cũ 01",
            "SYNTHETIC mật khẩu user C mới 02",
          );
          await waitWithin(arrived, 2000, "User C password request arrival");
          session.clear();
          assert.equal(
            session.accept(session.ticket(), {
              token: "synthetic-user-d-token",
              identity: userD,
            }),
            true,
          );
        } finally {
          setHoldPasswordGate(null);
          releaseResolve();
        }
        await view.waitFor(
          () =>
            view.find((n) => n.type === "form").props["aria-busy"] === false,
        );
        const staleKeyC = seen.filter((c) => c.url === "/auth/v1/password")[
          beforeRace
        ]?.key;
        assert.ok(staleKeyC, "User C request must have reached the server");
        answers.length = 0;
        answers.push([200, userD]);
        await fillAndSubmitPasswordForm(
          view,
          "SYNTHETIC mật khẩu user D cũ 01",
          "SYNTHETIC mật khẩu user D mới 02",
        );
        await view.waitFor(() => completed === 2);
        const freshKeyD = seen
          .filter((c) => c.url === "/auth/v1/password")
          .at(-1).key;
        assert.notEqual(
          freshKeyD,
          staleKeyC,
          "stale in-flight uncertain reply after singleton clear+accept must not leak Idempotency-Key into User D",
        );
      } finally {
        view.unmount();
      }
    },
  ));

test("Item #6: AppShell renders statusLabel when account is null, defaults to sign-in prompt, and hides sidebar/Settings/Logout", () => {
  const { AppShell } = loadSsrModule("packages/ui/src/components/AppShell.tsx");
  const { staffLabel } = loadSsrModule("apps/desktop/src/accounts/view.ts");
  const baseProps = {
    route: "login",
    collapsed: false,
    onToggleCollapse: () => {},
    theme: "light",
    onToggleTheme: () => {},
    onNavigate: () => {},
    onLogout: () => {},
    account: null,
    role: "Tuyển dụng",
    connection: "Dữ liệu lưu trên máy này",
    notice: null,
    navGroups: [],
    hasOwnMain: true,
  };

  // (a) Mandatory password-change header: account=null + statusLabel with display_name.
  const mandatoryHtml = renderToStaticMarkup(
    React.createElement(
      AppShell,
      {
        ...baseProps,
        statusLabel: `Đổi mật khẩu cho ${staffLabel({ login_name: "lan.nguyen", display_name: "Nguyễn Lan" })}`,
      },
      React.createElement(
        "main",
        { id: "workspace-main", tabIndex: -1 },
        "gate",
      ),
    ),
  );
  assert.match(
    mandatoryHtml,
    /data-slot="cv-shell-status-label"[^>]*>Đổi mật khẩu cho Nguyễn Lan<\/span>/u,
  );
  assert.doesNotMatch(mandatoryHtml, /Đăng nhập để tiếp tục/u);
  assert.doesNotMatch(mandatoryHtml, /data-slot="sidebar-account-button"/u);
  assert.doesNotMatch(mandatoryHtml, /Cài đặt/u);

  // (b) Default sign-in screen: account=null without statusLabel preserves default text.
  const defaultHtml = renderToStaticMarkup(
    React.createElement(
      AppShell,
      { ...baseProps, hasOwnMain: false },
      React.createElement("div", null, "login"),
    ),
  );
  assert.match(
    defaultHtml,
    /data-slot="cv-shell-status-label"[^>]*>Đăng nhập để tiếp tục<\/span>/u,
  );
  assert.doesNotMatch(defaultHtml, /data-slot="sidebar-account-button"/u);
  assert.doesNotMatch(defaultHtml, /Cài đặt/u);

  // (c) Fallback to login_name when display_name is null or blank.
  for (const identity of [
    { login_name: "lan.nguyen", display_name: null },
    { login_name: "lan.nguyen", display_name: "   " },
  ]) {
    const fallbackHtml = renderToStaticMarkup(
      React.createElement(
        AppShell,
        {
          ...baseProps,
          statusLabel: `Đổi mật khẩu cho ${staffLabel(identity)}`,
        },
        React.createElement(
          "main",
          { id: "workspace-main", tabIndex: -1 },
          "gate",
        ),
      ),
    );
    assert.match(
      fallbackHtml,
      /data-slot="cv-shell-status-label"[^>]*>Đổi mật khẩu cho lan\.nguyen<\/span>/u,
    );
  }

  // (d) Signed-in shell (account != null) renders sidebar account button and ignores statusLabel.
  const signedInHtml = renderToStaticMarkup(
    React.createElement(
      AppShell,
      {
        ...baseProps,
        route: "overview",
        account: "Nguyễn Lan",
        statusLabel: "Should not appear",
        hasOwnMain: false,
      },
      React.createElement("div", null, "workspace"),
    ),
  );
  assert.match(signedInHtml, /data-slot="sidebar-account-button"/u);
  assert.match(signedInHtml, /Nguyễn Lan/u);
  assert.doesNotMatch(signedInHtml, /data-slot="cv-shell-status-label"/u);
  assert.doesNotMatch(signedInHtml, /Should not appear/u);
  assert.match(
    mandatoryHtml,
    /<a href="#workspace-main" class="cv-shell-skip-link">/u,
    "skip-to-content link must target #workspace-main",
  );
  assert.doesNotMatch(mandatoryHtml, /Thanh điều hướng bên trái/u);
  assert.doesNotMatch(mandatoryHtml, /Đăng xuất/u);
});

test("Pass1 Bug #1: stale in-flight DesktopAccess.recheck() must NOT regress password_change_required back to true after submitPasswordChange completes", async () => {
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-race-user",
    role: "recruiter",
    expires_at: new Date(Date.now() + 120_000).toISOString(),
    password_change_required: true,
  };
  let holdSessionGate = null;
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      response.setHeader("Content-Type", "application/json");
      if (request.url === "/auth/v1/instance") {
        response.end(
          JSON.stringify({
            version: "auth-v1",
            instance_id: identity.instance_id,
            realm: "local",
            realm_key: "synthetic-recheck-race",
            state: "initialized",
          }),
        );
        return;
      }
      if (request.url === "/auth/v1/login") {
        response.end(
          JSON.stringify({
            token: "synthetic-recheck-race-token",
            identity,
            password_change_required: true,
          }),
        );
        return;
      }
      if (request.url === "/auth/v1/session") {
        const snapshot = { ...identity, password_change_required: true };
        if (holdSessionGate) {
          const gate = holdSessionGate;
          holdSessionGate = null;
          gate.arrived();
          gate.promise.then(() => {
            if (!response.destroyed && !response.writableEnded) {
              response.end(JSON.stringify(snapshot));
            }
          });
          return;
        }
        response.end(JSON.stringify(snapshot));
        return;
      }
      if (request.url === "/auth/v1/password") {
        response.end(
          JSON.stringify({ ...identity, password_change_required: false }),
        );
        return;
      }
      if (request.url === "/auth/v1/logout") {
        response.end(JSON.stringify({ committed: true }));
        return;
      }
      response.statusCode = 404;
      response.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const access = new DesktopAccess({
    profile: "test",
    realm_key: "synthetic-recheck-race",
    execution_mode: "standalone",
    api_origin: `http://127.0.0.1:${server.address().port}`,
    request_timeout_ms: 2000,
    company_ui: { session_recheck_ms: 60_000 },
  });
  try {
    await access.initialize();
    await access.login("synthetic-race-user", "SYNTHETIC mật khẩu tạm thời 01");
    assert.equal(access.snapshot().identity.password_change_required, true);

    let arrivedResolve;
    const arrived = new Promise((r) => {
      arrivedResolve = r;
    });
    let releaseResolve;
    const release = new Promise((r) => {
      releaseResolve = r;
    });
    holdSessionGate = { arrived: arrivedResolve, promise: release };

    // 1. Start recheck() while password_change_required is still true; server captures stale true.
    const recheckPromise = access.recheck();
    await arrived;

    // 2. User completes mandatory password change while recheck() is in flight.
    const outcome = await submitPasswordChange(
      access.session,
      "SYNTHETIC mật khẩu tạm thời 01",
      "SYNTHETIC mật khẩu mới an toàn 02",
    );
    assert.equal(outcome.kind, "changed");
    assert.equal(access.snapshot().identity.password_change_required, false);
    assert.equal(access.session.identity().password_change_required, false);

    // 3. Stale recheck() response arrives with password_change_required=true.
    releaseResolve();
    assert.equal(await recheckPromise, true);
    assert.equal(
      access.snapshot().identity.password_change_required,
      false,
      "stale recheck() must NOT regress DesktopAccess snapshot back to password_change_required=true",
    );
    assert.equal(
      access.session.identity().password_change_required,
      false,
      "stale recheck() must NOT regress MemorySessionState back to password_change_required=true",
    );
  } finally {
    access.dispose();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Pass1 Bug #2: stale #verifyForbidden must NOT corrupt identity updated concurrently, and undefined vs false must not spuriously notify", async () => {
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-forbid-race",
    role: "recruiter",
    expires_at: new Date(Date.now() + 120_000).toISOString(),
    password_change_required: true,
  };
  let holdSessionGate = null;
  let sessionReply = { ...identity };
  let sessionStatus = 200;
  let passwordStatus = 200;
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      response.setHeader("Content-Type", "application/json");
      if (request.url === "/auth/v1/session") {
        const status = sessionStatus;
        const payload = { ...sessionReply };
        if (holdSessionGate) {
          const gate = holdSessionGate;
          holdSessionGate = null;
          gate.arrived();
          gate.promise.then(() => {
            if (!response.destroyed && !response.writableEnded) {
              response.statusCode = status;
              response.end(JSON.stringify(payload));
            }
          });
          return;
        }
        response.statusCode = status;
        response.end(JSON.stringify(payload));
        return;
      }
      if (request.url === "/auth/v1/password") {
        if (passwordStatus === 403) {
          response.statusCode = 403;
          response.end(
            JSON.stringify({
              code: "PASSWORD_CHANGE_REQUIRED",
              message: "Change required",
            }),
          );
          return;
        }
        response.end(
          JSON.stringify({ ...identity, password_change_required: false }),
        );
        return;
      }
      if (request.url === "/staff/v1/companies") {
        response.statusCode = 403;
        response.end(
          JSON.stringify({
            code: "PASSWORD_CHANGE_REQUIRED",
            message: "Change required",
          }),
        );
        return;
      }
      response.statusCode = 404;
      response.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const context = {
    instanceId: identity.instance_id,
    realmKey: "synthetic-forbid-race",
    mode: "standalone",
    origin: `http://127.0.0.1:${server.address().port}`,
    timeoutMs: 2000,
  };
  try {
    // Case A: 403 triggers #verifyForbidden (held with stale true) while updateIdentity flips flag to false.
    let stored = null;
    const persistence = {
      read: () => stored,
      write: (v) => {
        stored = v;
      },
      remove: () => {
        stored = null;
      },
    };
    const session = new MemorySessionState(context, persistence);
    const ticket = session.ticket();
    assert.equal(
      session.accept(ticket, {
        token: "synthetic-forbid-token",
        identity,
        password_change_required: true,
      }),
      true,
    );
    let arrivedResolve;
    const arrived = new Promise((r) => {
      arrivedResolve = r;
    });
    let releaseResolve;
    const release = new Promise((r) => {
      releaseResolve = r;
    });
    holdSessionGate = { arrived: arrivedResolve, promise: release };

    const forbiddenCall = session.client().GET("/staff/v1/companies");
    await arrived;

    // Concurrent password change succeeds and updates identity to password_change_required=false.
    const outcome = await submitPasswordChange(
      session,
      "SYNTHETIC mật khẩu tạm thời 01",
      "SYNTHETIC mật khẩu mới an toàn 02",
    );
    assert.equal(outcome.kind, "changed");
    assert.equal(session.identity().password_change_required, false);

    // Release stale #verifyForbidden /auth/v1/session reply carrying password_change_required=true.
    releaseResolve();
    const denied = await forbiddenCall;
    assert.equal(denied.response.status, 403);
    assert.equal(
      session.identity().password_change_required,
      false,
      "stale #verifyForbidden must NOT overwrite newer updateIdentity with password_change_required=true",
    );
    assert.equal(
      JSON.parse(stored).identity.password_change_required,
      false,
      "stale #verifyForbidden must NOT corrupt persisted password_change_required",
    );
    session.clear();

    // Case B: identity with undefined password_change_required hitting 403 when server says false must NOT spuriously notify.
    const legacyIdentity = { ...identity };
    delete legacyIdentity.password_change_required;
    sessionReply = { ...identity, password_change_required: false };
    const sessionB = new MemorySessionState(context);
    assert.equal(
      sessionB.accept(sessionB.ticket(), {
        token: "synthetic-forbid-token-b",
        identity: legacyIdentity,
      }),
      true,
    );
    let notifies = 0;
    const unsub = sessionB.subscribe(() => {
      notifies += 1;
    });
    const deniedB = await sessionB.client().GET("/staff/v1/companies");
    unsub();
    assert.equal(deniedB.response.status, 403);
    assert.equal(
      notifies,
      0,
      "undefined vs false password_change_required during #verifyForbidden must not spuriously notify",
    );
    sessionB.clear();

    // Case C: 403 on POST /auth/v1/password when /auth/v1/session returns 401 clears session and returns rejected 401.
    sessionStatus = 401;
    passwordStatus = 403;
    const sessionC = new MemorySessionState(context);
    const ticketC = sessionC.ticket();
    assert.equal(
      sessionC.accept(ticketC, {
        token: "synthetic-forbid-token-c",
        identity,
      }),
      true,
    );
    const outcomeC = await submitPasswordChange(
      sessionC,
      "SYNTHETIC mật khẩu tạm thời 01",
      "SYNTHETIC mật khẩu mới an toàn 02",
    );
    assert.equal(outcomeC.kind, "rejected");
    assert.equal(outcomeC.status, 401);
    assert.equal(sessionC.isCurrent(ticketC), false);
    assert.equal(sessionC.identity(), undefined);

    // Case D: 403 on GET /staff/v1/companies when /auth/v1/session returns 401 clears session.
    const sessionD = new MemorySessionState(context);
    const ticketD = sessionD.ticket();
    assert.equal(
      sessionD.accept(ticketD, {
        token: "synthetic-forbid-token-d",
        identity,
      }),
      true,
    );
    const deniedD = await sessionD.client().GET("/staff/v1/companies");
    assert.equal(deniedD.response.status, 403);
    assert.equal(sessionD.isCurrent(ticketD), false);
    assert.equal(sessionD.identity(), undefined);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Pass1 Bug #4 & Dialog edge cases: same-tick double-submit sends 1 POST, visibility toggles & resets on submit, Escape blocked while pending, focus restores on close, and 401 never calls onCompleted", () =>
  passwordServer(async ({ session, identity, seen, answers }) => {
    const { PasswordChangeDialog, PasswordChangeScreen } = loadTsxModule(
      "apps/desktop/src/accounts/password-change-form.tsx",
    );
    const { createElement: h, useState: useHarnessState } = HarnessReact;

    // Mount a host with an opener button so AccountDialog focus restoration is verified end-to-end.
    let completed = 0;
    let closeCalls = 0;
    const customLimits = {
      password_min_characters: 20,
      password_max_characters: 32,
    };
    function DialogHost() {
      const [open, setOpen] = useHarnessState(false);
      return h(
        "div",
        null,
        h(
          "button",
          {
            type: "button",
            "data-opener": "true",
            onClick: () => setOpen(true),
          },
          "Mở đổi mật khẩu",
        ),
        open
          ? h(PasswordChangeDialog, {
              session,
              limits: customLimits,
              onCompleted: () => {
                completed += 1;
                setOpen(false);
              },
              onClose: () => {
                closeCalls += 1;
                setOpen(false);
              },
            })
          : null,
      );
    }

    const view = mount(DialogHost, {});
    try {
      // Focus opener and open dialog.
      const opener = view.find((n) => n.props["data-opener"] === "true");
      opener.focus();
      opener.props.onClick();
      await view.flush();

      // Custom limits appear in help text and validation (no hardcoded 15/128).
      assert.match(view.text(), /Từ 20 đến 32 ký tự/u);
      assert.match(
        passwordChangeProblem(
          "SYNTHETIC hiện tại 01",
          "short18characters!",
          "short18characters!",
          customLimits,
        ),
        /20 đến 32/u,
      );
      assert.match(
        passwordChangeProblem(
          "SYNTHETIC hiện tại 01",
          `${"a".repeat(20)}\n`,
          `${"a".repeat(20)}\n`,
          customLimits,
        ),
        /20 đến 32/u,
      );
      // Whitespace-only password of valid length is allowed (matches NIST SP 800-63B & backend), control chars rejected.
      assert.equal(
        passwordChangeProblem(
          "SYNTHETIC hiện tại 01",
          " ".repeat(20),
          " ".repeat(20),
          customLimits,
        ),
        null,
      );
      for (const ch of ["\r", "\n", "\t", "\x00", "\x7f"]) {
        assert.match(
          passwordChangeProblem(
            "SYNTHETIC hiện tại 01",
            `${"a".repeat(19)}${ch}`,
            `${"a".repeat(19)}${ch}`,
            customLimits,
          ),
          /ký tự điều khiển/u,
        );
      }

      // Visibility toggle button checks: aria-controls points to exact 3 input IDs, aria-pressed & type toggle.
      const inputs = view.findAll((n) => n.type === "input");
      const toggleBtn = view.find(
        (n) => n.type === "button" && n.props["aria-controls"] !== undefined,
      );
      assert.equal(
        toggleBtn.props["aria-controls"],
        inputs.map((i) => i.props.id).join(" "),
      );
      assert.equal(toggleBtn.props["aria-pressed"], false);
      assert.equal(toggleBtn.text(), "Hiện mật khẩu");
      assert.deepEqual(
        inputs.map((i) => i.props.type),
        ["password", "password", "password"],
      );
      toggleBtn.props.onClick();
      await view.flush();
      assert.equal(
        view.find((n) => n.props["aria-controls"] !== undefined).props[
          "aria-pressed"
        ],
        true,
      );
      assert.equal(
        view.find((n) => n.props["aria-controls"] !== undefined).text(),
        "Ẩn mật khẩu",
      );
      assert.deepEqual(
        view.findAll((n) => n.type === "input").map((i) => i.props.type),
        ["text", "text", "text"],
      );

      // Fill valid 24-char passwords and fire TWO onSubmit events synchronously in the SAME tick before flush!
      const valid24 = "SYNTHETIC mật khẩu mới 24";
      view
        .findAll((n) => n.type === "input")[0]
        .props.onChange({ target: { value: "SYNTHETIC mật khẩu cũ 01" } });
      await view.flush();
      view
        .findAll((n) => n.type === "input")[1]
        .props.onChange({ target: { value: valid24 } });
      await view.flush();
      view
        .findAll((n) => n.type === "input")[2]
        .props.onChange({ target: { value: valid24 } });
      await view.flush();

      answers.push([503, { code: "DATABASE_UNAVAILABLE" }]);
      const form = view.find((n) => n.type === "form");
      form.props.onSubmit({ preventDefault() {} });
      form.props.onSubmit({ preventDefault() {} });
      await view.flush();

      // While pending: visibility toggle is disabled AND reset to hidden, Escape (onCancel) MUST NOT close dialog!
      const togglePending = view.find(
        (n) => n.props["aria-controls"] !== undefined,
      );
      assert.equal(togglePending.props.disabled, true);
      assert.equal(
        togglePending.props["aria-pressed"],
        false,
        "visibility must reset to hidden on submit",
      );
      assert.deepEqual(
        view.findAll((n) => n.type === "input").map((i) => i.props.type),
        ["password", "password", "password"],
      );
      const pendingDialog = view.find((n) => n.props.role === "dialog");
      assert.ok(pendingDialog);
      let escapePrevented = false;
      pendingDialog.props.onEscapeKeyDown({
        preventDefault() {
          escapePrevented = true;
        },
      });
      globalThis.window.dispatchEvent({
        type: "keydown",
        key: "Escape",
        preventDefault() {},
      });
      await view.flush();
      assert.equal(escapePrevented, true);
      assert.equal(
        closeCalls,
        0,
        "Escape key MUST NOT close PasswordChangeDialog while pending",
      );
      assert.ok(view.find((n) => n.props.role === "dialog"));

      // Wait for 503 uncertain to settle; assert ONLY ONE POST was fired despite synchronous double-submit!
      await view.waitFor(
        () => view.find((n) => n.type === "form").props["aria-busy"] === false,
      );
      assert.equal(
        seen.filter((c) => c.url === "/auth/v1/password").length,
        1,
        "synchronous same-tick double-submit MUST NOT fire a second POST",
      );
      assert.equal(
        view.find((n) => n.props["aria-controls"] !== undefined).props[
          "aria-pressed"
        ],
        false,
        "visibility must remain hidden after uncertain settle",
      );

      // Now Escape while idle closes dialog and restores focus to opener!
      globalThis.window.dispatchEvent({
        type: "keydown",
        key: "Escape",
        preventDefault() {},
      });
      await view.flush();
      assert.equal(closeCalls, 1);
      assert.equal(
        view.find((n) => n.props.role === "dialog"),
        null,
      );
      assert.equal(
        globalThis.document.activeElement,
        opener,
        "closing dialog via Escape must restore focus to opener",
      );

      // Reopen dialog -> visibility is false, fresh state; close via Cancel restores focus to opener.
      opener.props.onClick();
      await view.flush();
      assert.equal(
        view.find((n) => n.props["aria-controls"] !== undefined).props[
          "aria-pressed"
        ],
        false,
      );
      const cancelBtn = view.find(
        (n) => n.type === "button" && n.text() === "Đóng",
      );
      cancelBtn.props.onClick();
      await view.flush();
      assert.equal(closeCalls, 2);
      assert.equal(globalThis.document.activeElement, opener);

      // Reopen dialog -> succeed -> closes dialog, calls onCompleted, restores focus to opener.
      opener.props.onClick();
      await view.flush();
      answers.push([200, { ...identity, password_change_required: false }]);
      await fillAndSubmitPasswordForm(
        view,
        "SYNTHETIC mật khẩu cũ 01",
        valid24,
      );
      await view.waitFor(() => completed === 1);
      await view.flush();
      assert.equal(
        view.find((n) => n.props.role === "dialog"),
        null,
      );
      assert.equal(
        globalThis.document.activeElement,
        opener,
        "closing dialog after success must restore focus to opener",
      );

      // Verify 401 during PasswordChangeScreen clears session without calling onCompleted or crashing.
      let screenCompleted = 0;
      const screenView = mount(PasswordChangeScreen, {
        session,
        onCompleted: () => {
          screenCompleted += 1;
        },
        onLogout: () => {},
      });
      try {
        const mainEl = screenView.find((n) => n.type === "main");
        assert.equal(mainEl.props.id, "workspace-main");
        assert.equal(mainEl.props.tabIndex, -1);
        answers.push([401, { code: "AUTH_DENIED" }]);
        await fillAndSubmitPasswordForm(
          screenView,
          "SYNTHETIC mật khẩu cũ 01",
          valid24,
        );
        await screenView.waitFor(
          () => screenView.find((n) => n.props.role === "alert") !== null,
        );
        assert.equal(screenCompleted, 0);
        assert.equal(session.identity(), undefined);
        assert.match(
          screenView.find((n) => n.props.role === "alert").text(),
          /Đăng nhập lại/u,
        );
      } finally {
        screenView.unmount();
      }
    } finally {
      view.unmount();
    }
  }));

test("Pass1 extra status & code matrix: 429/422 without code, 403 PASSWORD_UNCHANGED, 500/502/503 uncertain", () => {
  assert.equal(
    passwordChangeErrorText(429, null),
    "Bạn đã thử đổi mật khẩu quá nhiều lần. Chờ một phút rồi thử lại.",
  );
  assert.equal(
    passwordChangeErrorText(422, null),
    "Mật khẩu mới chưa đúng chính sách hiện tại. Kiểm tra độ dài và bỏ ký tự điều khiển.",
  );
  assert.equal(
    passwordChangeErrorText(403, "PASSWORD_UNCHANGED"),
    "Mật khẩu mới phải khác mật khẩu hiện tại.",
  );
  for (const status of [500, 502, 503]) {
    assert.equal(
      passwordChangeErrorText(status, null),
      PASSWORD_CHANGE_UNCERTAIN,
    );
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

test("Round2 Item #2: closing and reopening PasswordChangeDialog reuses Idempotency-Key for same scope and resets after user switch", () =>
  passwordServer(async ({ session, identity, seen, answers }) => {
    const { PasswordChangeDialog } = loadTsxModule(
      "apps/desktop/src/accounts/password-change-form.tsx",
    );
    const view1 = mount(PasswordChangeDialog, {
      session,
      onCompleted: () => {},
      onClose: () => {},
    });
    try {
      answers.push("drop");
      await fillAndSubmitPasswordForm(
        view1,
        "SYNTHETIC mật khẩu cũ hợp lệ 01",
        "SYNTHETIC mật khẩu mới an toàn 02",
      );
      await view1.waitFor(
        () =>
          seen.filter((c) => c.url === "/auth/v1/password").length === 1 &&
          view1.find((n) => n.type === "form").props["aria-busy"] === false,
      );
    } finally {
      view1.unmount();
    }
    const firstKey = seen.filter((c) => c.url === "/auth/v1/password")[0].key;
    assert.ok(firstKey);

    // Reopen dialog on the exact same live session scope -> must reuse firstKey.
    const view2 = mount(PasswordChangeDialog, {
      session,
      onCompleted: () => {},
      onClose: () => {},
    });
    try {
      answers.push([200, { ...identity, password_change_required: false }]);
      await fillAndSubmitPasswordForm(
        view2,
        "SYNTHETIC mật khẩu cũ hợp lệ 01",
        "SYNTHETIC mật khẩu mới an toàn 02",
      );
      await view2.waitFor(
        () =>
          seen.filter((c) => c.url === "/auth/v1/password").length === 2 &&
          view2.find((n) => n.type === "form").props["aria-busy"] === false,
      );
    } finally {
      view2.unmount();
    }
    const reopenedKey = seen.filter((c) => c.url === "/auth/v1/password")[1]
      .key;
    assert.equal(
      reopenedKey,
      firstKey,
      "reopening PasswordChangeDialog after uncertain outcome must reuse the same Idempotency-Key",
    );

    // Leave another uncertain key, then log out and sign in as another user on the same MemorySessionState.
    const view3 = mount(PasswordChangeDialog, {
      session,
      onCompleted: () => {},
      onClose: () => {},
    });
    try {
      answers.push("drop");
      await fillAndSubmitPasswordForm(
        view3,
        "SYNTHETIC mật khẩu cũ hợp lệ 02",
        "SYNTHETIC mật khẩu mới an toàn 03",
      );
      await view3.waitFor(
        () =>
          seen.filter((c) => c.url === "/auth/v1/password").length === 3 &&
          view3.find((n) => n.type === "form").props["aria-busy"] === false,
      );
    } finally {
      view3.unmount();
    }
    const beforeLogoutKey = seen.filter((c) => c.url === "/auth/v1/password")[2]
      .key;

    session.clear();
    const otherUser = {
      ...identity,
      user_id: randomUUID(),
      session_id: randomUUID(),
      login_name: "synthetic-other-user",
      password_change_required: false,
    };
    assert.equal(
      session.accept(session.ticket(), {
        token: "synthetic-other-user-token",
        identity: otherUser,
      }),
      true,
    );
    const view4 = mount(PasswordChangeDialog, {
      session,
      onCompleted: () => {},
      onClose: () => {},
    });
    try {
      answers.push([200, otherUser]);
      await fillAndSubmitPasswordForm(
        view4,
        "SYNTHETIC mật khẩu user khác cũ 01",
        "SYNTHETIC mật khẩu user khác mới 02",
      );
      await view4.waitFor(
        () => seen.filter((c) => c.url === "/auth/v1/password").length === 4,
      );
    } finally {
      view4.unmount();
    }
    const otherUserKey = seen.filter((c) => c.url === "/auth/v1/password")[3]
      .key;
    assert.notEqual(
      otherUserKey,
      beforeLogoutKey,
      "logging out and signing in as another user must generate a fresh Idempotency-Key",
    );
  }));

test("Round2 Item #1: unconfirmed mandatory password change still notifies when recheck clears flag, and logout does not", async () => {
  // Pure helper matrix.
  assert.equal(
    didMandatoryChangeComplete(
      { sessionId: "s1", required: true },
      { sessionId: "s1", required: false },
    ),
    true,
  );
  assert.equal(
    didMandatoryChangeComplete(
      { sessionId: "s1", required: true },
      { sessionId: undefined, required: false },
    ),
    false,
  );
  assert.equal(
    didMandatoryChangeComplete(
      { sessionId: "s1", required: true },
      { sessionId: "s2", required: false },
    ),
    false,
  );
  assert.equal(
    didMandatoryChangeComplete(
      { sessionId: "s1", required: false },
      { sessionId: "s1", required: false },
    ),
    false,
  );

  // Verify main.tsx wires didMandatoryChangeComplete inside a useEffect AFTER [sessionId] and [passwordChangeRequired].
  const mainSource = readFileSync(
    path.join(ROOT, "apps/desktop/src/main.tsx"),
    "utf8",
  );
  const sessionEffectIdx = mainSource.indexOf("}, [sessionId, replaceRoute]);");
  const requiredEffectIdx = mainSource.indexOf("}, [passwordChangeRequired]);");
  const mandatoryEffectIdx = mainSource.indexOf("didMandatoryChangeComplete(");
  assert.ok(sessionEffectIdx !== -1 && requiredEffectIdx !== -1);
  assert.ok(
    mandatoryEffectIdx > sessionEffectIdx &&
      mandatoryEffectIdx > requiredEffectIdx,
    "main.tsx must run didMandatoryChangeComplete in a useEffect after both [sessionId] and [passwordChangeRequired]",
  );

  // The forced screen shows and checks the installed limits, not the built-in ones.
  const forcedScreen = mainSource.slice(
    mainSource.indexOf("<PasswordChangeScreen"),
    mainSource.indexOf(
      "onCompleted",
      mainSource.indexOf("<PasswordChangeScreen"),
    ),
  );
  assert.match(
    forcedScreen,
    /limits=\{access\.passwordLimits \?\? DEFAULT_PASSWORD_LIMITS\}/u,
  );

  // End-to-end loopback: POST /auth/v1/password commits on server but reply is dropped; recheck() clears flag on same session.
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-mandatory-drop",
    role: "recruiter",
    expires_at: new Date(Date.now() + 120_000).toISOString(),
    password_change_required: true,
  };
  let liveIdentity = { ...identity };
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.setHeader("Content-Type", "application/json");
      if (request.url === "/auth/v1/instance") {
        response.end(
          JSON.stringify({
            version: "auth-v1",
            instance_id: identity.instance_id,
            realm: "local",
            realm_key: "synthetic-mandatory-drop",
            state: "initialized",
          }),
        );
        return;
      }
      if (request.url === "/auth/v1/login") {
        response.end(
          JSON.stringify({
            token: "synthetic-mandatory-drop-token",
            identity: liveIdentity,
            password_change_required: liveIdentity.password_change_required,
          }),
        );
        return;
      }
      if (request.url === "/auth/v1/session") {
        response.end(JSON.stringify(liveIdentity));
        return;
      }
      if (request.url === "/auth/v1/password") {
        // Server commits the password change, then drops the reply.
        liveIdentity = { ...liveIdentity, password_change_required: false };
        response.destroy();
        return;
      }
      if (request.url === "/auth/v1/logout") {
        response.end(JSON.stringify({ committed: true }));
        return;
      }
      response.statusCode = 404;
      response.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let access;
  try {
    access = new DesktopAccess({
      profile: "test",
      realm_key: "synthetic-mandatory-drop",
      execution_mode: "standalone",
      api_origin: origin,
      request_timeout_ms: 1000,
      company_ui: { session_recheck_ms: 60_000 },
    });
    await access.initialize();
    await access.login(
      "synthetic-mandatory-drop",
      "SYNTHETIC mật khẩu tạm thời 01",
    );
    assert.equal(access.snapshot().identity?.password_change_required, true);
    const { PasswordChangeScreen } = loadTsxModule(
      "apps/desktop/src/accounts/password-change-form.tsx",
    );
    const {
      createElement: h,
      useEffect: useHarnessEffect,
      useRef: useHarnessRef,
      useState: useHarnessState,
      useSyncExternalStore: useHarnessStore,
    } = HarnessReact;
    const focused = [];
    const subscribe = (listener) => access.subscribe(listener);
    const getSnapshot = () => access.snapshot();

    function UnconfirmedShell() {
      const snap = useHarnessStore(subscribe, getSnapshot);
      const [route, setRoute] = useHarnessState("login");
      const [notice, setNotice] = useHarnessState("");
      const sessionId = snap.identity?.session_id;
      const required = Boolean(snap.identity?.password_change_required);
      const prevMandatory = useHarnessRef({ sessionId, required });
      useHarnessEffect(() => {
        if (!required) return;
        setNotice("");
      }, [required]);
      useHarnessEffect(() => {
        const prev = prevMandatory.current;
        prevMandatory.current = { sessionId, required };
        if (didMandatoryChangeComplete(prev, { sessionId, required })) {
          setNotice(PASSWORD_CHANGE_SUCCESS);
          setRoute("overview");
          focused.push("overview-h1");
        }
      }, [sessionId, required]);
      if (required && access.session) {
        return h(PasswordChangeScreen, {
          session: access.session,
          onCompleted: () => {},
          onLogout: () => {
            void access.logout();
          },
        });
      }
      return h(
        "div",
        { "data-route": route },
        notice ? h("p", { role: "status" }, notice) : null,
      );
    }

    const view = mount(UnconfirmedShell, {});
    try {
      await fillAndSubmitPasswordForm(
        view,
        "SYNTHETIC mật khẩu tạm thời 01",
        "SYNTHETIC mật khẩu mới an toàn 02",
      );
      await view.waitFor(() => view.text().includes(PASSWORD_CHANGE_UNCERTAIN));
      assert.equal(await access.recheck(), true);
      await view.waitFor(
        () => view.find((n) => n.props["data-route"] === "overview") !== null,
      );
      assert.equal(
        view.find((n) => n.props.role === "status")?.text(),
        PASSWORD_CHANGE_SUCCESS,
      );
      assert.deepEqual(focused, ["overview-h1"]);
    } finally {
      view.unmount();
    }

    // Logging out from mandatory screen must NOT trigger PASSWORD_CHANGE_SUCCESS.
    liveIdentity = { ...identity, session_id: randomUUID() };
    await access.login(
      "synthetic-mandatory-drop",
      "SYNTHETIC mật khẩu tạm thời 02",
    );
    focused.length = 0;
    const logoutView = mount(UnconfirmedShell, {});
    try {
      assert.ok(logoutView.find((n) => n.type === "form"));
      await access.logout();
      await logoutView.waitFor(
        () => logoutView.find((n) => n.type === "form") === null,
      );
      await logoutView.flush();
      assert.equal(
        logoutView.find((n) => n.props.role === "status"),
        null,
      );
      assert.deepEqual(focused, []);
    } finally {
      logoutView.unmount();
    }
  } finally {
    access?.dispose();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("khung-7: voluntary PasswordChangeDialog uses a fresh Idempotency-Key after recheck clears mandatory flag (sequential and in-flight race)", async () => {
  const { PasswordChangeScreen, PasswordChangeDialog } = loadTsxModule(
    "apps/desktop/src/accounts/password-change-form.tsx",
  );
  const p0 = "SYNTHETIC mật khẩu tạm thời 00";
  const p1 = "SYNTHETIC mật khẩu mới thứ nhất 01";
  const p2 = "SYNTHETIC mật khẩu mới thứ hai 02";

  async function runScenario(mode) {
    const identity = {
      instance_id: randomUUID(),
      tenant_id: randomUUID(),
      user_id: randomUUID(),
      session_id: randomUUID(),
      login_name: `synthetic-khung7-${mode}`,
      role: "recruiter",
      expires_at: new Date(Date.now() + 120_000).toISOString(),
      password_change_required: true,
    };
    let liveIdentity = { ...identity };
    const receipts = new Map();
    const seen = [];
    let releaseHeldPost;
    let markPostHeld;
    const postHeld = new Promise((resolve) => {
      markPostHeld = resolve;
    });
    const postGate = new Promise((resolve) => {
      releaseHeldPost = resolve;
    });
    let firstPost = true;

    const server = createServer((request, response) => {
      let raw = "";
      request.on("data", (chunk) => {
        raw += chunk;
      });
      request.on("end", () => {
        response.setHeader("Content-Type", "application/json");
        if (request.url === "/auth/v1/instance") {
          response.end(
            JSON.stringify({
              version: "auth-v1",
              instance_id: identity.instance_id,
              realm: "local",
              realm_key: "synthetic-khung7",
              state: "initialized",
            }),
          );
          return;
        }
        if (request.url === "/auth/v1/login") {
          response.end(
            JSON.stringify({
              token: "synthetic-khung7-token",
              identity: liveIdentity,
              password_change_required: liveIdentity.password_change_required,
            }),
          );
          return;
        }
        if (request.url === "/auth/v1/session") {
          response.end(JSON.stringify(liveIdentity));
          return;
        }
        if (request.url === "/auth/v1/password") {
          const key = request.headers["idempotency-key"] ?? "";
          const body = JSON.parse(raw);
          const digest = JSON.stringify([
            body.current_password,
            body.new_password,
          ]);
          const entry = { key, body, status: 200 };
          seen.push(entry);
          if (receipts.has(key) && receipts.get(key) !== digest) {
            entry.status = 409;
            response.statusCode = 409;
            response.end(JSON.stringify({ code: "IDEMPOTENCY_CONFLICT" }));
            return;
          }
          receipts.set(key, digest);
          liveIdentity = { ...liveIdentity, password_change_required: false };
          if (firstPost) {
            firstPost = false;
            entry.status = "drop";
            if (mode === "race") {
              markPostHeld();
              void postGate.then(() => {
                response.destroy();
              });
              return;
            }
            response.destroy();
            return;
          }
          response.end(JSON.stringify(liveIdentity));
          return;
        }
        if (request.url === "/auth/v1/logout") {
          response.end(JSON.stringify({ committed: true }));
          return;
        }
        response.statusCode = 404;
        response.end("{}");
      });
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${String(server.address().port)}`;
    let access;
    try {
      access = new DesktopAccess({
        profile: "test",
        realm_key: "synthetic-khung7",
        execution_mode: "standalone",
        api_origin: origin,
        request_timeout_ms: 1000,
        company_ui: { session_recheck_ms: 60_000 },
      });
      await access.initialize();
      await access.login(identity.login_name, p0);
      assert.equal(access.session.identity()?.password_change_required, true);

      const view = mount(PasswordChangeScreen, {
        session: access.session,
        onCompleted: () => {},
        onLogout: () => {},
      });
      try {
        await fillAndSubmitPasswordForm(view, p0, p1);
        if (mode === "race") {
          await postHeld;
          assert.equal(await access.recheck(), true);
          assert.equal(
            access.session.identity()?.password_change_required,
            false,
          );
          releaseHeldPost();
          await view.waitFor(
            () => !view.find((n) => n.type === "form").props["aria-busy"],
          );
        } else {
          await view.waitFor(() =>
            view.text().includes(PASSWORD_CHANGE_UNCERTAIN),
          );
          assert.equal(await access.recheck(), true);
          assert.equal(
            access.session.identity()?.password_change_required,
            false,
          );
        }
      } finally {
        view.unmount();
      }

      assert.equal(seen.length, 1);
      const firstKey = seen[0].key;
      assert.ok(firstKey);

      let completed = 0;
      const dialogView = mount(PasswordChangeDialog, {
        session: access.session,
        onCompleted: () => {
          completed += 1;
        },
        onClose: () => {},
      });
      try {
        await fillAndSubmitPasswordForm(dialogView, p1, p2);
        await dialogView.waitFor(() => seen.length === 2 && completed === 1);
      } finally {
        dialogView.unmount();
      }

      assert.notEqual(
        seen[1].key,
        firstKey,
        `${mode}: voluntary change after mandatory completion must generate a fresh Idempotency-Key`,
      );
      assert.equal(seen[1].status, 200);
    } finally {
      releaseHeldPost?.();
      access?.dispose();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }

  await runScenario("sequential");
  await runScenario("race");
});
