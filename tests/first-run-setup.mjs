// First run of an installed copy: the access layer shows the setup screen while the workspace
// has no administrator, creates it with the shell's proof, signs in and asks for the default
// policies. A fake API on loopback stands in for the real one.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  DesktopAccess,
  LOGIN_NAME_MAX_LENGTH,
  LOGIN_NAME_PATTERN,
  SETUP_MESSAGES,
  validSetupLoginName,
} from "../apps/desktop/src/companies/access.ts";

const realm = "local-workspace";
const instance = randomUUID();

function fakeApi() {
  const state = {
    installation: "new",
    proofs: [],
    bootstrapStatus: 200,
    bootstrapCode: null,
    commitThenFail: false,
    defaults: 0,
    defaultsStatus: 200,
    onDefaultsRequest: null,
    sessionChecks: 0,
    sessionStatus: 200,
    onSessionRequest: null,
    token: "synthetic-token",
    sessionId: randomUUID(),
    bodies: [],
  };
  const tenantId = randomUUID();
  const userId = randomUUID();
  const expiresAt = new Date(Date.now() + 120_000).toISOString();
  const kinds = ["source", "consent", "retention", "erasure", "resource"];
  const currentIdentity = () => ({
    instance_id: instance,
    tenant_id: tenantId,
    user_id: userId,
    session_id: state.sessionId,
    login_name: "quantri",
    role: "admin",
    expires_at: expiresAt,
  });
  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      response.setHeader("Content-Type", "application/json");
      const reply = (status, body) => {
        response.statusCode = status;
        response.end(JSON.stringify(body));
      };
      if (request.url === "/auth/v1/instance")
        return reply(200, {
          version: "auth-v1",
          instance_id: instance,
          realm: "local",
          realm_key: realm,
          state: state.installation,
        });
      if (request.url === "/auth/v1/bootstrap") {
        state.proofs.push(request.headers["x-bootstrap-authority"]);
        state.bodies.push(JSON.parse(raw));
        if (state.commitThenFail) {
          // The administrator is created, but the reply is an error.
          state.installation = "initialized";
          return reply(state.bootstrapStatus, { code: state.bootstrapCode });
        }
        if (state.bootstrapStatus !== 200)
          return reply(state.bootstrapStatus, { code: state.bootstrapCode });
        state.installation = "initialized";
        return reply(200, { committed: true });
      }
      if (request.url === "/auth/v1/login")
        return reply(200, {
          token: state.token,
          identity: currentIdentity(),
        });
      if (request.url === "/auth/v1/session") {
        state.sessionChecks += 1;
        const finish = (status = state.sessionStatus) => {
          if (response.writableEnded || response.destroyed) return;
          if (status !== 200) {
            reply(status, { code: "AUTH_REQUIRED" });
            return;
          }
          reply(200, currentIdentity());
        };
        if (state.onSessionRequest) {
          state.onSessionRequest(finish, request.headers.authorization);
          return;
        }
        finish();
        return;
      }
      if (request.url === "/staff/v1/policies/defaults") {
        state.defaults += 1;
        const finish = () => {
          if (response.writableEnded || response.destroyed) return;
          if (state.defaultsStatus !== 200) {
            reply(state.defaultsStatus, { code: "DATABASE_UNAVAILABLE" });
            return;
          }
          const ids = Object.fromEntries(kinds.map((k) => [k, randomUUID()]));
          reply(200, { ...ids, created: Object.keys(ids) });
        };
        if (state.onDefaultsRequest) {
          state.onDefaultsRequest(finish);
          return;
        }
        finish();
        return;
      }
      if (request.url === "/auth/v1/logout")
        return reply(200, { committed: true });
      return reply(404, {});
    });
  });
  return { server, state };
}

async function withApi(run) {
  const api = fakeApi();
  await new Promise((resolve) => api.server.listen(0, "127.0.0.1", resolve));
  const port = api.server.address().port;
  const configuration = {
    profile: "standalone",
    realm_key: realm,
    execution_mode: "standalone",
    api_origin: `http://127.0.0.1:${port}`,
    request_timeout_ms: 2000,
    company_ui: { session_recheck_ms: 60_000 },
  };
  try {
    await run(api.state, configuration);
  } finally {
    api.server.closeAllConnections();
    api.server.close();
  }
}

test("a new installed workspace shows setup, then signs in with default policies", async () => {
  await withApi(async (state, configuration) => {
    let issued = 0;
    const access = new DesktopAccess(
      configuration,
      async () => `proof-${++issued}`,
    );
    await access.initialize();
    assert.equal(access.snapshot().state, "setup");
    assert.equal(
      await access.setup("Cơ quan thử", "quantri", "mật-khẩu-đủ-dài-123"),
      true,
    );
    assert.deepEqual(state.proofs, ["proof-1"]);
    assert.deepEqual(state.bodies[0], {
      instance_id: instance,
      login_name: "quantri",
      password: "mật-khẩu-đủ-dài-123",
      agency_name: "Cơ quan thử",
    });
    assert.equal(access.snapshot().state, "active");
    // Made once for the administrator's session, in the background.
    for (let i = 0; i < 50 && state.defaults === 0; i++)
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(state.defaults, 1);
    assert.equal(access.policiesPending, false);
    await access.recheck();
    assert.equal(state.defaults, 1);
    access.dispose();
  });
});

test("a refused setup explains itself and a retry asks for a fresh proof", async () => {
  await withApi(async (state, configuration) => {
    let issued = 0;
    const access = new DesktopAccess(
      configuration,
      async () => `proof-${++issued}`,
    );
    await access.initialize();
    state.bootstrapStatus = 422;
    state.bootstrapCode = "PASSWORD_POLICY";
    assert.equal(await access.setup("Cơ quan", "quantri", "ngắn"), false);
    assert.equal(access.snapshot().state, "setup");
    assert.equal(access.snapshot().message, SETUP_MESSAGES.PASSWORD_POLICY);
    state.bootstrapStatus = 403;
    state.bootstrapCode = "BOOTSTRAP_DENIED";
    await access.setup("Cơ quan", "quantri", "mật-khẩu-đủ-dài-123");
    assert.equal(access.snapshot().message, SETUP_MESSAGES.BOOTSTRAP_DENIED);
    state.bootstrapStatus = 200;
    assert.equal(
      await access.setup("Cơ quan", "quantri", "mật-khẩu-đủ-dài-123"),
      true,
    );
    assert.deepEqual(state.proofs, ["proof-1", "proof-2", "proof-3"]);
    access.dispose();
  });
});

test("without the desktop shell there is no proof, and nothing is sent", async () => {
  await withApi(async (state, configuration) => {
    const access = new DesktopAccess(configuration);
    await access.initialize();
    assert.equal(
      await access.setup("Cơ quan", "quantri", "mật-khẩu-đủ-dài-123"),
      false,
    );
    assert.equal(
      access.snapshot().message,
      SETUP_MESSAGES.BOOTSTRAP_PROOF_UNAVAILABLE,
    );
    assert.deepEqual(state.proofs, []);
    access.dispose();
  });
});

test("a development build never offers setup for a new workspace", async () => {
  await withApi(async (_state, configuration) => {
    const access = new DesktopAccess(
      { ...configuration, profile: "development" },
      async () => "proof",
    );
    await access.initialize();
    assert.equal(access.snapshot().state, "error");
    access.dispose();
  });
});

test("the password rule shown matches the installed policy", () => {
  const policy = JSON.parse(
    readFileSync(
      new URL(
        "../infra/config/authentication-standalone.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.match(
    SETUP_MESSAGES.PASSWORD_POLICY,
    new RegExp(
      `từ ${String(policy.password_min_characters)} đến ${String(policy.password_max_characters)} ký tự`,
      "u",
    ),
  );
});

test("a bootstrap that committed but answered badly ends on the sign-in screen", async () => {
  for (const [status, code] of [
    [502, null],
    [403, "BOOTSTRAP_CLOSED"],
  ]) {
    await withApi(async (state, configuration) => {
      const access = new DesktopAccess(configuration, async () => "proof");
      await access.initialize();
      state.commitThenFail = true;
      state.bootstrapStatus = status;
      state.bootstrapCode = code;
      assert.equal(
        await access.setup("Cơ quan", "quantri", "mật-khẩu-đủ-dài-123"),
        false,
      );
      assert.equal(access.snapshot().state, "login");
      assert.equal(access.snapshot().message, SETUP_MESSAGES.BOOTSTRAP_CLOSED);
      access.dispose();
    });
  }
});

test("a refusal does not switch to sign-in while the workspace is still new", async () => {
  await withApi(async (state, configuration) => {
    const access = new DesktopAccess(configuration, async () => "proof");
    await access.initialize();
    state.bootstrapStatus = 502;
    await access.setup("Cơ quan", "quantri", "mật-khẩu-đủ-dài-123");
    assert.equal(access.snapshot().state, "setup");
    assert.match(access.snapshot().message, /Không kết nối được/u);
    access.dispose();
  });
});

test("an administrator signing in later also gets the default policies", async () => {
  await withApi(async (state, configuration) => {
    state.installation = "initialized";
    const access = new DesktopAccess(configuration, async () => "proof");
    await access.initialize();
    assert.equal(access.snapshot().state, "login");
    await access.login("quantri", "mật-khẩu-đủ-dài-123");
    assert.equal(access.snapshot().state, "active");
    for (let i = 0; i < 50 && state.defaults === 0; i++)
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(state.defaults, 1);
    access.dispose();
  });
});

test("setup login validation and INPUT_INVALID enforce rules", () => {
  assert.equal(LOGIN_NAME_MAX_LENGTH, 64);
  assert.equal(LOGIN_NAME_PATTERN.test("quantri"), true);
  assert.match(SETUP_MESSAGES.INPUT_INVALID, /1 đến 64 ký tự/u);
  assert.match(
    SETUP_MESSAGES.INPUT_INVALID,
    /bắt đầu bằng chữ thường không dấu hoặc số/u,
  );
  for (const bad of [
    "",
    "_quantri",
    ".admin",
    "-admin",
    "Admin",
    "quản",
    "a b",
    "a".repeat(65),
  ]) {
    assert.equal(validSetupLoginName(bad), false, `reject ${bad}`);
  }
  for (const good of [
    "a",
    "0",
    "quantri",
    "0admin",
    "a.b_c-1",
    "a".repeat(64),
  ]) {
    assert.equal(validSetupLoginName(good), true, `accept ${good}`);
  }
});

test("policiesPending resets on logout and session switch", async () => {
  await withApi(async (state, configuration) => {
    state.installation = "initialized";
    state.defaultsStatus = 503;
    const access = new DesktopAccess(configuration, async () => "proof");
    try {
      await access.initialize();
      await access.login("quantri", "mật-khẩu-đủ-dài-123");
      for (let i = 0; i < 50 && !access.policiesPending; i++) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(state.defaults, 1);
      assert.equal(access.policiesPending, true);

      await access.logout();
      assert.equal(access.snapshot().state, "login");
      assert.equal(access.policiesPending, false);

      // Session 2 succeeds and keeps policiesPending false.
      state.defaultsStatus = 200;
      state.sessionId = randomUUID();
      await access.login("quantri", "mật-khẩu-đủ-dài-123");
      for (let i = 0; i < 50 && state.defaults < 2; i++) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(state.defaults, 2);
      assert.equal(access.policiesPending, false);

      // dispose() also clears policiesPending.
      state.defaultsStatus = 503;
      assert.equal(await access.ensureDefaultPolicies(), false);
      assert.equal(access.policiesPending, true);
      access.dispose();
      assert.equal(access.policiesPending, false);
    } finally {
      access.dispose();
    }
  });
});

test("stale default policies never leak across sessions", async () => {
  await withApi(async (state, configuration) => {
    state.installation = "initialized";
    state.defaultsStatus = 503;
    let releaseFirst = () => {};
    let releaseSecond = () => {};
    let markFirstReached = () => {};
    const firstReached = new Promise((resolve) => {
      markFirstReached = resolve;
    });
    state.onDefaultsRequest = (finish) => {
      state.onDefaultsRequest = null;
      releaseFirst = finish;
      markFirstReached();
    };
    const access = new DesktopAccess(configuration, async () => "proof");
    try {
      await access.initialize();
      await access.login("quantri", "mật-khẩu-đủ-dài-123");
      await firstReached;
      assert.equal(state.defaults, 1);

      let markSecondReached = () => {};
      const secondReached = new Promise((resolve) => {
        markSecondReached = resolve;
      });
      state.onDefaultsRequest = (finish) => {
        state.onDefaultsRequest = null;
        releaseSecond = finish;
        markSecondReached();
      };
      const staleCall = access.ensureDefaultPolicies();
      await secondReached;

      await access.logout();
      releaseFirst();
      releaseSecond();
      assert.equal(await staleCall, false);
      assert.equal(access.policiesPending, false);

      state.defaultsStatus = 200;
      state.sessionId = randomUUID();
      await access.login("quantri", "mật-khẩu-đủ-dài-123");
      for (let i = 0; i < 50 && state.defaults < 3; i++) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(state.defaults, 3);
      assert.equal(access.policiesPending, false);
    } finally {
      releaseFirst();
      releaseSecond();
      access.dispose();
    }
  });
});

test("DesktopAccess.recheck deduplicates concurrent calls, handles 401/follow-up, and isolates sessions", async () => {
  await withApi(async (state, configuration) => {
    state.installation = "initialized";
    const access = new DesktopAccess(configuration, async () => "proof");
    let releaseGate = () => {};
    try {
      await access.initialize();
      await access.login("quantri", "mật-khẩu-đủ-dài-123");
      assert.equal(access.snapshot().state, "active");

      // 1. Two concurrent recheck() calls share one /auth/v1/session request and both resolve true.
      let reached;
      const reachedPromise = new Promise((resolve) => {
        reached = resolve;
      });
      state.onSessionRequest = (finish) => {
        state.onSessionRequest = null;
        releaseGate = finish;
        reached();
      };
      const p1 = access.recheck();
      const p2 = access.recheck();
      await reachedPromise;
      assert.equal(state.sessionChecks, 1);
      releaseGate(200);
      assert.deepEqual(await Promise.all([p1, p2]), [true, true]);

      // 2. Immediate follow-up after p1 resolves sends a fresh second request.
      assert.equal(await access.recheck(), true);
      assert.equal(state.sessionChecks, 2);

      // 3. Concurrent recheck() calls awaiting a 401 both resolve false with identity already cleared.
      let reached401;
      const reached401Promise = new Promise((resolve) => {
        reached401 = resolve;
      });
      state.onSessionRequest = (finish) => {
        state.onSessionRequest = null;
        releaseGate = finish;
        reached401();
      };
      const p3 = access.recheck();
      const p4 = access.recheck();
      await reached401Promise;
      assert.equal(state.sessionChecks, 3);
      releaseGate(401);
      assert.equal(await p4, false);
      assert.equal(access.session.identity(), undefined);
      assert.equal(await p3, false);

      // 4. Switching from session A to session B while A's recheck is in flight isolates session B.
      const sessionAId = randomUUID();
      const sessionBId = randomUUID();
      state.sessionId = sessionAId;
      state.token = "synthetic-token-session-a";
      await access.login("quantri", "mật-khẩu-đủ-dài-123");
      assert.equal(access.session.identity()?.session_id, sessionAId);

      let reachedA;
      let releaseA = () => {};
      const reachedAPromise = new Promise((resolve) => {
        reachedA = resolve;
      });
      const seenAuth = [];
      state.onSessionRequest = (finish, auth) => {
        seenAuth.push(auth);
        state.onSessionRequest = null;
        releaseA = finish;
        reachedA();
      };
      const recheckA = access.recheck();
      await reachedAPromise;
      assert.equal(state.sessionChecks, 4);

      access.session.clear();
      state.sessionId = sessionBId;
      state.token = "synthetic-token-session-b";
      await access.login("quantri", "mật-khẩu-đủ-dài-123");
      assert.equal(access.session.identity()?.session_id, sessionBId);

      state.onSessionRequest = (finish, auth) => {
        seenAuth.push(auth);
        state.onSessionRequest = null;
        finish(200);
      };
      assert.equal(await access.recheck(), true);
      assert.equal(state.sessionChecks, 5);
      assert.deepEqual(seenAuth, [
        "Bearer synthetic-token-session-a",
        "Bearer synthetic-token-session-b",
      ]);

      releaseA(401);
      assert.equal(await recheckA, false);
      assert.equal(access.snapshot().state, "active");
      assert.equal(access.snapshot().message, "");
      assert.equal(access.session.identity()?.session_id, sessionBId);
    } finally {
      releaseGate();
      access.dispose();
    }
  });
});
