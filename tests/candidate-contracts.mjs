import assert from "node:assert/strict";
import { test } from "node:test";
import { MemorySessionState } from "../packages/api-client/src/session.ts";
import {
  CandidateCommandVault,
  CandidateReadSlot,
} from "../apps/desktop/src/candidates/lifecycle.ts";

// Synthetic local units of lifecycle semantics only, no HTTP/DB/native claim.
function session() {
  const value = new MemorySessionState({
    realmKey: "synthetic-candidate-lifecycle",
    instanceId: "synthetic-instance",
    mode: "standalone",
    origin: "http://127.0.0.1:43123",
    timeoutMs: 500,
  });
  const identity = {
    instance_id: "synthetic-instance",
    session_id: "synthetic-session",
    tenant_id: "synthetic-agency",
    user_id: "synthetic-user",
    login_name: "synthetic-recruiter",
    role: "recruiter",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  assert.equal(
    value.accept(value.ticket(), { token: "synthetic-unit-only", identity }),
    true,
  );
  return { value, identity };
}

test("uncertain command retains exact body/key on remount, one command per session authority", () => {
  const { value } = session();
  const vault = new CandidateCommandVault();
  const command = {
    key: "synthetic-key",
    body: { contact: "SYNTHETIC", consent: true },
  };
  assert.equal(vault.begin(value, "record-a", command), true);
  assert.equal(vault.activate(value), command);
  assert.equal(vault.target(value), "record-a");
  assert.equal(vault.begin(value, "record-b", { key: "second-key" }), false);
  assert.equal(vault.current(value), command);
  assert.equal(vault.complete(value, "record-b", command), false);
  assert.equal(vault.complete(value, "record-a", command), true);
  assert.equal(vault.current(value), null);
});

test("record navigation retains unresolved command; explicit purge and late completion preserve newer target", () => {
  const { value } = session();
  const vault = new CandidateCommandVault();
  const old = { key: "old" };
  const next = { key: "next" };
  assert.equal(vault.begin(value, "record-a", old), true);
  assert.equal(vault.activate(value), old);
  assert.equal(vault.target(value), "record-a");
  vault.purge(value);
  assert.equal(vault.current(value), null);
  assert.equal(vault.begin(value, "record-b", next), true);
  assert.equal(vault.complete(value, "record-a", old), false);
  assert.equal(vault.current(value), next);
  assert.equal(vault.target(value), "record-b");
});

test("logout, reauthentication and identity/session replacement cannot reuse private commands", () => {
  const { value, identity } = session();
  const vault = new CandidateCommandVault();
  const old = { key: "old" };
  vault.begin(value, "record-a", old);
  value.clear();
  assert.equal(vault.current(value), null);
  value.accept(value.ticket(), { token: "new-synthetic-token", identity });
  assert.equal(vault.activate(value), null);
  const next = { key: "next" };
  vault.begin(value, "record-a", next);
  assert.equal(vault.complete(value, "record-a", old), false);
  assert.equal(vault.current(value), next);
  value.accept(value.ticket(), {
    token: "third",
    identity: { ...identity, session_id: "another-session" },
  });
  assert.equal(vault.current(value), null);
});

test("read replacement ignores an old response and old cleanup cannot cancel the new read", async () => {
  const { value } = session();
  const slot = new CandidateReadSlot();
  let releaseOld;
  let releaseNew;
  const old = slot.run(
    value,
    () =>
      new Promise((resolve) => {
        releaseOld = resolve;
      }),
  );
  const next = slot.run(
    value,
    () =>
      new Promise((resolve) => {
        releaseNew = resolve;
      }),
  );
  releaseOld("old-person");
  assert.equal(await old, undefined);
  releaseNew("selected-person");
  assert.equal(await next, "selected-person");
});

test("dispose/selection and logout suppress stale reads including rejected old replies", async () => {
  const { value } = session();
  const slot = new CandidateReadSlot();
  let rejectOld;
  const old = slot.run(
    value,
    () =>
      new Promise((_, reject) => {
        rejectOld = reject;
      }),
  );
  slot.clear();
  rejectOld(new Error("late transport error"));
  assert.equal(await old, undefined);
  let release;
  const next = slot.run(
    value,
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  value.clear();
  release("private-old-person");
  assert.equal(await next, undefined);
});

test("same-generation session identity replacement invalidates a pending read", async () => {
  const { value, identity } = session();
  const slot = new CandidateReadSlot();
  let release;
  const pending = slot.run(
    value,
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  value.accept(value.ticket(), {
    token: "new-synthetic",
    identity: { ...identity, user_id: "another-synthetic-user" },
  });
  release("old-user-private-data");
  assert.equal(await pending, undefined);
});

test("realm instances keep different pending bodies even with equal record identifiers", () => {
  const { value } = session();
  const { value: other } = session();
  const vault = new CandidateCommandVault();
  const own = { key: "first-key", body: "private-first" };
  const separate = { key: "other-key", body: "private-other" };
  assert.equal(vault.begin(value, "same-record-id", own), true);
  assert.equal(vault.current(other), null);
  assert.equal(vault.begin(other, "same-record-id", separate), true);
  assert.equal(vault.complete(other, "same-record-id", own), false);
  assert.equal(vault.current(other), separate);
  assert.equal(vault.current(value), own);
});

for (const field of ["tenant_id", "user_id", "session_id", "role"]) {
  test(`same-generation ${field} change purges a pending command and rejects its completion`, () => {
    const { value, identity } = session();
    const vault = new CandidateCommandVault();
    const old = { key: "synthetic-old", body: { display_name: "SYNTHETIC" } };
    assert.equal(vault.begin(value, "record-a", old), true);
    value.accept(value.ticket(), {
      token: "synthetic-new",
      identity: { ...identity, [field]: field === "role" ? "admin" : "other" },
    });
    assert.equal(vault.current(value), null);
    assert.equal(vault.target(value), null);
    assert.equal(vault.complete(value, "record-a", old), false);
  });
}
