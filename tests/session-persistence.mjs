import assert from "node:assert/strict";
import { MemorySessionState } from "../packages/api-client/src/session.ts";

const context = {
  instanceId: "synthetic-instance-a",
  realmKey: "synthetic-workspace-a",
  mode: "standalone",
  origin: "http://127.0.0.1:8237",
  timeoutMs: 1000,
};
const identity = {
  instance_id: context.instanceId,
  tenant_id: "synthetic-tenant",
  user_id: "synthetic-user",
  session_id: "synthetic-session",
  login_name: "synthetic-user",
  role: "recruiter",
  expires_at: new Date(Date.now() + 60_000).toISOString(),
};
const result = { token: "synthetic-test-token-not-a-real-session", identity };

function memoryStore(initial = null) {
  let value = initial;
  return {
    read: () => value,
    write: (next) => {
      value = next;
    },
    remove: () => {
      value = null;
    },
    get value() {
      return value;
    },
  };
}

let calls = 0;
function serve(status, body = identity) {
  calls = 0;
  globalThis.fetch = async (url, init) => {
    calls += 1;
    assert.equal(url, `${context.origin}/auth/v1/session`);
    assert.equal(init.headers.Authorization, `Bearer ${result.token}`);
    return new Response(JSON.stringify(body), { status });
  };
}

// Signing in keeps the session; clearing (logout, 401, expiry) forgets it.
const store = memoryStore();
const state = new MemorySessionState(context, store);
assert.equal(state.accept(state.ticket(), result), true);
assert.deepEqual(JSON.parse(store.value), result);
state.clear();
assert.equal(store.value, null);

// A reload resumes only a session the server still confirms.
const kept = JSON.stringify(result);
serve(200);
const resumed = memoryStore(kept);
const reloaded = new MemorySessionState(context, resumed);
assert.equal(await reloaded.restore(), true);
assert.equal(reloaded.identity().user_id, "synthetic-user");
assert.equal(calls, 1);

serve(401, { code: "AUTH_DENIED" });
const revoked = memoryStore(kept);
const denied = new MemorySessionState(context, revoked);
assert.equal(await denied.restore(), false);
assert.equal(denied.identity(), undefined);
assert.equal(revoked.value, null);

// The server must describe the very same session.
serve(200, { ...identity, session_id: "another-session" });
const swapped = memoryStore(kept);
assert.equal(await new MemorySessionState(context, swapped).restore(), false);
assert.equal(swapped.value, null);

// Foreign, expired and damaged entries never reach the server.
for (const entry of [
  JSON.stringify({
    ...result,
    identity: { ...identity, instance_id: "other" },
  }),
  JSON.stringify({
    ...result,
    identity: { ...identity, expires_at: new Date(0).toISOString() },
  }),
  "{not json",
]) {
  serve(200);
  const damaged = memoryStore(entry);
  assert.equal(await new MemorySessionState(context, damaged).restore(), false);
  assert.equal(calls, 0);
  assert.equal(damaged.value, null);
}

// Without persistence nothing is restored, as before.
assert.equal(await new MemorySessionState(context).restore(), false);

// A concurrent live login must never be overwritten or wiped by an in-flight restore().
{
  const newerIdentity = {
    ...identity,
    user_id: "synthetic-user-2",
    session_id: "synthetic-session-2",
    login_name: "synthetic-user-2",
  };
  const newerResult = {
    token: "synthetic-newer-login-token-not-real",
    identity: newerIdentity,
  };

  // Case A: restore() verifies as 200 AFTER accept() logged in a newer session.
  let resolveVerify;
  globalThis.fetch = () =>
    new Promise((resolve) => {
      resolveVerify = (status, body) =>
        resolve(new Response(JSON.stringify(body), { status }));
    });
  const storeA = memoryStore(kept);
  const stateA = new MemorySessionState(context, storeA);
  const restoringA = stateA.restore();
  assert.equal(stateA.accept(stateA.ticket(), newerResult), true);
  resolveVerify(200, identity);
  assert.equal(await restoringA, false);
  assert.equal(stateA.identity()?.session_id, "synthetic-session-2");
  assert.deepEqual(JSON.parse(storeA.value), newerResult);

  // Case B: restore() fails with 401 AFTER accept() logged in a newer session.
  // Persistence must keep the newer session instead of removing it.
  const storeB = memoryStore(kept);
  const stateB = new MemorySessionState(context, storeB);
  const restoringB = stateB.restore();
  assert.equal(stateB.accept(stateB.ticket(), newerResult), true);
  resolveVerify(401, { code: "AUTH_DENIED" });
  assert.equal(await restoringB, false);
  assert.equal(stateB.identity()?.session_id, "synthetic-session-2");
  assert.deepEqual(JSON.parse(storeB.value), newerResult);

  // Case C: clear() + new accept() while restore() is in flight -> newer session survives.
  const storeC = memoryStore(kept);
  const stateC = new MemorySessionState(context, storeC);
  const restoringC = stateC.restore();
  stateC.clear();
  assert.equal(stateC.accept(stateC.ticket(), newerResult), true);
  resolveVerify(401, { code: "AUTH_DENIED" });
  assert.equal(await restoringC, false);
  assert.equal(stateC.identity()?.session_id, "synthetic-session-2");
  assert.deepEqual(JSON.parse(storeC.value), newerResult);
}

// The desktop window keeps a session only across a reload of the same tab: a tab
// reopened after it was closed (sessionStorage comes back) must sign in again.
const { windowSessionStorage } =
  await import("../apps/desktop/src/companies/access.ts");
const saved = new Map();
globalThis.window = {
  sessionStorage: {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
    removeItem: (key) => saved.delete(key),
  },
};
const navigation = (type) => {
  globalThis.performance.getEntriesByType = () => [{ type }];
};
const windowStore = windowSessionStorage("cv.session.test");
windowStore.write(kept);
navigation("reload");
assert.equal(windowStore.read(), kept);
navigation("back_forward");
assert.equal(windowStore.read(), null);
assert.equal(saved.has("cv.session.test"), false);
windowStore.write(kept);
navigation("navigate");
assert.equal(windowStore.read(), null);
assert.equal(saved.size, 0);
console.log("session persistence: ok");
