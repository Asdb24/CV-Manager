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

test("uncertain command retains exact body/key on remount, one command per purpose", () => {
  const { value } = session();
  const vault = new CandidateCommandVault();
  const command = {
    key: "synthetic-key",
    body: { contact: "SYNTHETIC", consent: true },
  };
  assert.equal(vault.begin(value, "purpose-a", command), true);
  assert.equal(vault.activate(value, "purpose-a"), command);
  assert.equal(vault.begin(value, "purpose-a", { key: "second-key" }), false);
  assert.equal(vault.current(value, "purpose-a"), command);
  assert.equal(vault.complete(value, "purpose-a", command), true);
  assert.equal(vault.current(value, "purpose-a"), null);
});

test("purpose switch purges prior personal command and late completion preserves newer command", () => {
  const { value } = session();
  const vault = new CandidateCommandVault();
  const old = { key: "old" };
  const next = { key: "next" };
  assert.equal(vault.begin(value, "purpose-a", old), true);
  assert.equal(vault.activate(value, "purpose-b"), null);
  assert.equal(vault.current(value, "purpose-a"), null);
  assert.equal(vault.begin(value, "purpose-b", next), true);
  assert.equal(vault.complete(value, "purpose-a", old), false);
  assert.equal(vault.current(value, "purpose-b"), next);
  assert.equal(vault.activate(value, "purpose-a"), null);
});

test("logout, reauthentication and identity/session replacement cannot reuse private commands", () => {
  const { value, identity } = session();
  const vault = new CandidateCommandVault();
  const old = { key: "old" };
  vault.begin(value, "purpose-a", old);
  value.clear();
  assert.equal(vault.current(value, "purpose-a"), null);
  value.accept(value.ticket(), { token: "new-synthetic-token", identity });
  assert.equal(vault.activate(value, "purpose-a"), null);
  const next = { key: "next" };
  vault.begin(value, "purpose-a", next);
  assert.equal(vault.complete(value, "purpose-a", old), false);
  assert.equal(vault.current(value, "purpose-a"), next);
  value.accept(value.ticket(), {
    token: "third",
    identity: { ...identity, session_id: "another-session" },
  });
  assert.equal(vault.current(value, "purpose-a"), null);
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

test("realm instances keep different pending bodies even with equal purpose text", () => {
  const { value } = session();
  const { value: other } = session();
  const vault = new CandidateCommandVault();
  const own = { key: "first-key", body: "private-first" };
  const separate = { key: "other-key", body: "private-other" };
  assert.equal(vault.begin(value, "same-purpose-text", own), true);
  assert.equal(vault.current(other, "same-purpose-text"), null);
  assert.equal(vault.begin(other, "same-purpose-text", separate), true);
  assert.equal(vault.complete(other, "same-purpose-text", own), false);
  assert.equal(vault.current(other, "same-purpose-text"), separate);
  assert.equal(vault.current(value, "same-purpose-text"), own);
});
