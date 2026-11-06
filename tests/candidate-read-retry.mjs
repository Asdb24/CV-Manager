import assert from "node:assert/strict";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import ts from "typescript";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { MemorySessionState } from "../packages/api-client/src/session.ts";
// Node test-only extension resolution for actual application TypeScript imports.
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
const { candidateAdapter } =
  await import("../apps/desktop/src/candidate-adapter.ts");
async function fixture(run) {
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-transport",
    role: "recruiter",
    expires_at: new Date(Date.now() + 60000).toISOString(),
  };
  const observations = [];
  let mode = "one-refusal";
  let abort;
  const server = createServer((request, response) => {
    observations.push({ method: request.method, url: request.url });
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/auth/v1/session") {
      response.statusCode = mode === "revoked" ? 401 : 200;
      response.end(
        JSON.stringify(mode === "revoked" ? { code: "AUTH_DENIED" } : identity),
      );
      return;
    }
    const reads = observations.filter(
      (x) => x.method === "GET" && x.url.startsWith("/staff/v1/candidates?"),
    ).length;
    if (mode === "unavailable") {
      response.statusCode = 503;
      response.end(JSON.stringify({ code: "DATABASE_UNAVAILABLE" }));
      return;
    }
    if (mode === "one-refusal" && reads === 2) {
      response.end(JSON.stringify({ items: [], next_after: null }));
      return;
    }
    response.statusCode = 403;
    response.end(
      JSON.stringify({
        code: "CANDIDATE_ACCESS_DENIED",
        message: "Synthetic denied read",
        field: null,
        action: null,
        errors: [],
      }),
    );
    if (mode === "aborted") abort.abort();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address();
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-retry",
    mode: "standalone",
    origin: `http://127.0.0.1:${address.port}`,
    timeoutMs: 1000,
  });
  assert(
    session.accept(session.ticket(), {
      token: "synthetic-private-test-token",
      identity,
    }),
  );
  try {
    await run({
      session,
      client: candidateAdapter(session),
      observations,
      setMode: (v) => {
        mode = v;
      },
      setAbort: (v) => {
        abort = v;
      },
    });
  } finally {
    session.clear();
    await new Promise((r) => server.close(r));
  }
}
const count = (x) =>
  x.filter(
    (o) => o.method === "GET" && o.url.startsWith("/staff/v1/candidates?"),
  ).length;
test("one refused snapshot is discarded; a fresh authorized read returns redacted server state", async () =>
  fixture(async ({ client, session, observations }) => {
    const page = await client.list(
      "",
      false,
      null,
      new AbortController().signal,
    );
    assert.deepEqual(page.items, []);
    assert.equal(count(observations), 2);
    assert(session.identity());
    assert.equal(
      observations.filter((x) => x.url === "/auth/v1/session").length,
      1,
    );
  }));
test("a repeated scoped refusal is not retried indefinitely or changed to success", async () =>
  fixture(async ({ client, session, observations, setMode }) => {
    setMode("always-denied");
    await assert.rejects(
      client.list("", false, null, new AbortController().signal),
      (e) => e.status === 403,
    );
    assert.equal(count(observations), 2);
    assert(session.identity());
  }));
test("revoked session cannot retry a refused read", async () =>
  fixture(async ({ client, session, observations, setMode }) => {
    setMode("revoked");
    await assert.rejects(
      client.list("", false, null, new AbortController().signal),
    );
    assert.equal(count(observations), 1);
    assert.equal(session.identity(), undefined);
  }));
test("cancelled read cannot issue a retry", async () =>
  fixture(async ({ client, observations, setMode, setAbort }) => {
    setMode("aborted");
    const controller = new AbortController();
    setAbort(controller);
    await assert.rejects(client.list("", false, null, controller.signal));
    assert.equal(count(observations), 1);
  }));
test("mutation refusal is never automatically replayed", async () =>
  fixture(async ({ client, observations, setMode }) => {
    setMode("always-denied");
    await assert.rejects(
      client.edit(randomUUID(), {}, randomUUID(), new AbortController().signal),
    );
    assert.equal(observations.filter((x) => x.method === "POST").length, 1);
  }));
test("service unavailability never gets the consent-boundary retry", async () =>
  fixture(async ({ client, observations, setMode }) => {
    setMode("unavailable");
    await assert.rejects(
      client.list("", false, null, new AbortController().signal),
      (e) => e.status === 503,
    );
    assert.equal(count(observations), 1);
  }));
