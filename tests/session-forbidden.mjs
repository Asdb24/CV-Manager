import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { MemorySessionState } from "../packages/api-client/src/session.ts";

// Owned loopback HTTP responses exercise the actual transport; no database claim.
const denied = {
  code: "CANDIDATE_ACCESS_DENIED",
  message: "SYNTHETIC record refusal",
};
const fields = [
  "instance_id",
  "tenant_id",
  "user_id",
  "session_id",
  "login_name",
  "role",
  "expires_at",
];
function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}
async function fixture(t, verify, options = {}) {
  const requests = [];
  const errors = [];
  let identity;
  const server = createServer((request, response) => {
    requests.push({
      method: request.method,
      path: request.url,
      authorization: request.headers.authorization,
      cookie: request.headers.cookie,
    });
    void Promise.resolve()
      .then(async () => {
        if (request.url === "/auth/v1/session")
          await verify({ request, response, identity });
        else if (request.url === "/auth/v1/logout")
          json(response, 200, { committed: true });
        else if (request.url === "/staff/v1/candidates")
          json(response, options.status ?? 403, denied);
        else json(response, 404, {});
      })
      .catch((error) => {
        errors.push(error);
        response.destroy();
      });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  const context = {
    instanceId: randomUUID(),
    realmKey: "synthetic-forbidden-session",
    mode: "standalone",
    origin: `http://127.0.0.1:${address.port}`,
    timeoutMs: options.timeoutMs ?? 1500,
  };
  identity = {
    instance_id: context.instanceId,
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-employee",
    role: "recruiter",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const state = new MemorySessionState(context);
  const token = "synthetic-forbidden-token";
  assert.equal(state.accept(state.ticket(), { token, identity }), true);
  t.after(async () => {
    state.clear();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    assert.deepEqual(
      errors,
      [],
      "loopback handlers must complete without error",
    );
  });
  return {
    state,
    identity,
    token,
    requests,
    server,
    checks: () => requests.filter((item) => item.path === "/auth/v1/session"),
    send: () => state.client().GET("/staff/v1/candidates"),
  };
}
async function assertDenied(promise) {
  const result = await promise;
  assert.equal(result.response.status, 403, "record refusal must remain a 403");
  assert.deepEqual(result.error, denied, "original refusal body is preserved");
  return result;
}

test("record 403 awaits complete real session identity and preserves the denial", async (t) => {
  const entered = deferred();
  const release = deferred();
  const f = await fixture(t, async ({ response, identity }) => {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.flushHeaders();
    entered.resolve();
    await release.promise;
    response.end(JSON.stringify(identity));
  });
  const ticket = f.state.ticket();
  let settled = false;
  const request = f.send().finally(() => {
    settled = true;
  });
  await entered.promise;
  assert.equal(settled, false, "403 must await the identity body");
  release.resolve();
  await assertDenied(request);
  assert.deepEqual(f.state.identity(), f.identity);
  assert.equal(f.state.isCurrent(ticket), true);
  assert.equal(f.checks().length, 1);
  assert.equal(f.checks()[0].method, "GET");
  assert.equal(f.checks()[0].authorization, `Bearer ${f.token}`);
  assert.equal(f.checks()[0].cookie, undefined);
});

for (const status of [401, 403, 503]) {
  test(`verification HTTP ${String(status)} closes the session but returns record 403`, async (t) => {
    const f = await fixture(t, ({ response }) => json(response, status, {}));
    const ticket = f.state.ticket();
    await assertDenied(f.send());
    assert.equal(f.state.identity(), undefined);
    assert.equal(f.state.isCurrent(ticket), false);
    assert.equal(f.checks().length, 1, "verification 403 must not recurse");
  });
}

for (const field of fields) {
  test(`missing verification identity field ${field} closes the session`, async (t) => {
    const f = await fixture(t, ({ response, identity }) => {
      const value = { ...identity };
      delete value[field];
      json(response, 200, value);
    });
    await assertDenied(f.send());
    assert.equal(f.state.identity(), undefined);
  });
  test(`changed verification identity field ${field} closes the session`, async (t) => {
    const f = await fixture(t, ({ response, identity }) => {
      const changed =
        field === "role"
          ? "admin"
          : field === "expires_at"
            ? new Date(Date.now() + 120_000).toISOString()
            : field === "login_name"
              ? "synthetic-other-employee"
              : randomUUID();
      json(response, 200, { ...identity, [field]: changed });
    });
    await assertDenied(f.send());
    assert.equal(f.state.identity(), undefined);
  });
}

for (const [name, body] of [
  ["null", () => null],
  ["array", () => []],
  ["wrapped identity", (identity) => ({ identity })],
  ["invalid field type", (identity) => ({ ...identity, user_id: 123 })],
  ["empty field", (identity) => ({ ...identity, login_name: "" })],
  ["invalid expiry", (identity) => ({ ...identity, expires_at: "invalid" })],
  [
    "expired identity",
    (identity) => ({ ...identity, expires_at: new Date(0).toISOString() }),
  ],
]) {
  test(`malformed verification ${name} closes the session`, async (t) => {
    const f = await fixture(t, ({ response, identity }) =>
      json(response, 200, body(identity)),
    );
    await assertDenied(f.send());
    assert.equal(f.state.identity(), undefined);
  });
}

test("invalid JSON closes the session", async (t) => {
  const f = await fixture(t, ({ response }) => {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end("{invalid");
  });
  await assertDenied(f.send());
  assert.equal(f.state.identity(), undefined);
});

test("verification redirects are refused without following or exposing the bearer", async (t) => {
  const f = await fixture(t, ({ response }) => {
    response.writeHead(302, { Location: "/redirected-session" });
    response.end();
  });
  await assertDenied(f.send());
  assert.equal(f.state.identity(), undefined);
  assert.equal(
    f.requests.some((item) => item.path === "/redirected-session"),
    false,
  );
});

test("offline verification closes the session", async (t) => {
  const f = await fixture(t, ({ response }) => response.destroy());
  await assertDenied(f.send());
  assert.equal(f.state.identity(), undefined);
});

test("verification body timeout closes the session", async (t) => {
  const f = await fixture(
    t,
    ({ response }) => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.flushHeaders();
    },
    { timeoutMs: 250 },
  );
  await assertDenied(f.send());
  assert.equal(f.state.identity(), undefined);
});

test("401 clears immediately without attempting session verification", async (t) => {
  const f = await fixture(t, () => assert.fail("401 must not verify"), {
    status: 401,
  });
  const ticket = f.state.ticket();
  try {
    assert.equal((await f.send()).response.status, 401);
  } catch (error) {
    // Existing immediate-clear behavior may abort the unread 401 response body.
    assert.equal(error.name, "AbortError");
  }
  assert.equal(f.state.identity(), undefined);
  assert.equal(f.state.isCurrent(ticket), false);
  assert.equal(f.checks().length, 0);
});

test("concurrent record 403 responses share one pending verification", async (t) => {
  const entered = deferred();
  const release = deferred();
  const allReceived = deferred();
  const f = await fixture(t, async ({ response, identity }) => {
    entered.resolve();
    await release.promise;
    json(response, 200, identity);
  });
  // Observe completion of real fetches without replacing any HTTP response.
  const originalFetch = globalThis.fetch;
  let received = 0;
  globalThis.fetch = async (...args) => {
    const response = await originalFetch(...args);
    if (new URL(response.url).pathname === "/staff/v1/candidates") {
      received += 1;
      if (received === 3) allReceived.resolve();
    }
    return response;
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const pending = [f.send(), f.send(), f.send()];
  await allReceived.promise;
  await entered.promise;
  await Promise.resolve();
  release.resolve();
  await Promise.all(pending.map(assertDenied));
  assert.equal(f.checks().length, 1);
  assert.deepEqual(f.state.identity(), f.identity);
  await assertDenied(f.send());
  assert.equal(f.checks().length, 2, "a later refusal must verify afresh");
});

for (const replacement of ["new generation", "new acceptance"]) {
  test(`late failed verification cannot clear a ${replacement}`, async (t) => {
    const entered = deferred();
    const release = deferred();
    const f = await fixture(t, async ({ request, response }) => {
      if (request.headers.authorization === `Bearer ${f.token}`) {
        entered.resolve();
        await release.promise;
        json(response, 403, {});
      } else json(response, 200, nextIdentity);
    });
    const pending = f.send();
    const settled = pending.then(
      () => undefined,
      () => undefined,
    );
    await entered.promise;
    if (replacement === "new generation") f.state.clear();
    const nextIdentity = { ...f.identity, session_id: randomUUID() };
    assert.equal(
      f.state.accept(f.state.ticket(), {
        token: "synthetic-new-token",
        identity: nextIdentity,
      }),
      true,
    );
    await assertDenied(f.send());
    release.resolve();
    await settled;
    assert.equal(
      f.checks().length,
      2,
      "a newer session verifies independently",
    );
    assert.deepEqual(f.state.identity(), nextIdentity);
  });
}

test("logout aborts pending verification and late success cannot restore the session", async (t) => {
  const entered = deferred();
  const release = deferred();
  const f = await fixture(t, async ({ response, identity }) => {
    entered.resolve();
    await release.promise;
    json(response, 200, identity);
  });
  const ticket = f.state.ticket();
  const settled = f.send().then(
    () => undefined,
    () => undefined,
  );
  await entered.promise;
  await f.state.logout();
  assert.equal(f.state.identity(), undefined);
  assert.equal(f.state.isCurrent(ticket), false);
  const logout = f.requests.find((item) => item.path === "/auth/v1/logout");
  assert.equal(logout.method, "POST");
  assert.equal(logout.authorization, `Bearer ${f.token}`);
  release.resolve();
  await settled;
  assert.equal(f.state.identity(), undefined);
});
