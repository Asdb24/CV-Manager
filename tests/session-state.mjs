import assert from "node:assert/strict";
import { MemorySessionState } from "../packages/api-client/src/session.ts";

const context = {
  instanceId: "synthetic-instance-a",
  realmKey: "synthetic-workspace-a",
  mode: "standalone",
  origin: "http://127.0.0.1:8237",
  timeoutMs: 1000,
};
const result = {
  token: "synthetic-test-token-not-a-real-session",
  identity: {
    instance_id: context.instanceId,
    tenant_id: "synthetic-tenant",
    user_id: "synthetic-user",
    session_id: "synthetic-session",
    login_name: "synthetic-user",
    role: "recruiter",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  },
};
const state = new MemorySessionState(context);
const old = state.ticket();
assert.equal(state.accept(old, result), true);
result.token = "changed-caller-copy";
assert.equal(state.identity().user_id, "synthetic-user");
const identity = state.identity();
identity.user_id = "changed";
assert.equal(state.identity().user_id, "synthetic-user");
state.clear();
assert.equal(state.accept(old, result), false);
assert.equal(state.identity(), undefined);
assert.equal(
  state.accept(state.ticket(), {
    ...result,
    identity: { ...result.identity, instance_id: "foreign" },
  }),
  false,
);
assert.equal(
  state.accept(state.ticket(), {
    ...result,
    identity: { ...result.identity, expires_at: "invalid" },
  }),
  false,
);
assert.equal(
  state.accept(state.ticket(), {
    ...result,
    identity: { ...result.identity, expires_at: new Date(0).toISOString() },
  }),
  false,
);
assert.throws(
  () => new MemorySessionState({ ...context, mode: "connected" }),
  /SESSION_TRANSPORT_INVALID/,
);
assert.throws(
  () =>
    new MemorySessionState({ ...context, origin: "http://foreign.invalid" }),
  /SESSION_TRANSPORT_INVALID/,
);
assert.throws(
  () =>
    new MemorySessionState({
      ...context,
      origin: "http://127.0.0.1:8237/path",
    }),
  /SESSION_TRANSPORT_INVALID/,
);
const server = new MemorySessionState({
  ...context,
  instanceId: "synthetic-server",
  mode: "connected",
  origin: "https://synthetic.example.invalid",
});
assert.equal(server.accept(old, result), false);
assert.equal(server.identity(), undefined);

// Expired identity() returns undefined without synchronous listener/storage side effects,
// schedules cleanup on a microtask, and client() clears immediately before sending any request.
{
  const realDateNow = Date.now;
  const realFetch = globalThis.fetch;
  try {
    let removed = 0;
    const persistence = {
      read: () => null,
      write: () => {},
      remove: () => {
        removed += 1;
      },
    };
    const expiring = new MemorySessionState(context, persistence);
    const ticket = expiring.ticket();
    assert.equal(expiring.accept(ticket, result), true);
    let calls = 0;
    expiring.subscribe(() => {
      calls += 1;
    });
    const pastExpiry = Date.parse(result.identity.expires_at) + 1;
    Date.now = () => pastExpiry;

    assert.equal(expiring.identity(), undefined);
    assert.equal(expiring.identity(), undefined);
    assert.equal(
      calls,
      0,
      "identity() must not notify subscribers synchronously on expiry",
    );
    assert.equal(
      removed,
      0,
      "identity() must not clear persistence synchronously during render/getSnapshot",
    );

    await Promise.resolve();
    assert.equal(calls, 1, "deferred microtask clears expired session once");
    assert.equal(removed, 1, "deferred microtask removes persisted session");
    assert.equal(expiring.isCurrent(ticket), false);

    // Transport boundary clears immediately and never attaches an expired Bearer token.
    Date.now = realDateNow;
    let removedOnRequest = 0;
    const persistence2 = {
      read: () => null,
      write: () => {},
      remove: () => {
        removedOnRequest += 1;
      },
    };
    const expiringRequest = new MemorySessionState(context, persistence2);
    const requestTicket = expiringRequest.ticket();
    assert.equal(expiringRequest.accept(requestTicket, result), true);
    let requestCalls = 0;
    expiringRequest.subscribe(() => {
      requestCalls += 1;
    });

    Date.now = () => pastExpiry;
    let seenAuth = "NOT_CALLED";
    let clearedBeforeFetch = false;
    globalThis.fetch = async (_request, init) => {
      seenAuth = new Headers(init?.headers).get("authorization");
      clearedBeforeFetch =
        removedOnRequest === 1 &&
        requestCalls === 1 &&
        !expiringRequest.isCurrent(requestTicket);
      return new Response("{}", {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    };

    const reply = await expiringRequest.client().GET("/staff/v1/access");
    assert.equal(reply.response.status, 401);
    assert.equal(
      seenAuth,
      null,
      "expired session must never send Authorization header",
    );
    assert.equal(
      clearedBeforeFetch,
      true,
      "expired session must be cleared from memory and storage before fetch runs",
    );
  } finally {
    Date.now = realDateNow;
    globalThis.fetch = realFetch;
  }
}

console.log(
  "MEMORY_SESSION_REALM_EXPIRY_AND_STALE_REPLY_CONTRACT: PASS (no native keyring claim)",
);
