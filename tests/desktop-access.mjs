import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { DesktopAccess } from "../apps/desktop/src/companies/access.ts";

// Owned HTTP transport supplement; real SQL authority has separate tests.
const instance = randomUUID();
const realm = "synthetic-access-recheck";
const passwordLimits = {
  password_min_characters: 20,
  password_max_characters: 256,
};
let identity;
let current;
const server = createServer((request, response) => {
  response.setHeader("Content-Type", "application/json");
  if (request.url === "/auth/v1/instance") {
    response.end(
      JSON.stringify({
        version: "auth-v1",
        instance_id: instance,
        realm: "local",
        realm_key: realm,
        state: "initialized",
        password_limits: passwordLimits,
      }),
    );
  } else if (request.url === "/auth/v1/login") {
    response.end(
      JSON.stringify({ token: "synthetic-owned-http-token", identity }),
    );
  } else if (request.url === "/auth/v1/session") {
    response.end(JSON.stringify(current));
  } else if (request.url === "/auth/v1/logout") {
    response.end(JSON.stringify({ committed: true }));
  } else {
    response.statusCode = 404;
    response.end("{}");
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert(address && typeof address !== "string");
const configuration = {
  profile: "test",
  realm_key: realm,
  execution_mode: "standalone",
  api_origin: `http://127.0.0.1:${address.port}`,
  request_timeout_ms: 1000,
  company_ui: { session_recheck_ms: 60000 },
};
const cases = [
  ["role", "admin"],
  ["session_id", randomUUID()],
  ["tenant_id", randomUUID()],
  ["user_id", randomUUID()],
  ["instance_id", randomUUID()],
  ["login_name", "synthetic-another-account"],
  ["expires_at", new Date(Date.now() + 180000).toISOString()],
];
try {
  for (const [field, value] of cases) {
    identity = {
      instance_id: instance,
      tenant_id: randomUUID(),
      user_id: randomUUID(),
      session_id: randomUUID(),
      login_name: "synthetic-employee",
      role: "recruiter",
      expires_at: new Date(Date.now() + 120000).toISOString(),
    };
    current = { ...identity };
    const access = new DesktopAccess(configuration);
    try {
      await access.initialize();
      await access.login("synthetic-employee", "synthetic-unit-password-only");
      assert.deepEqual(access.session.identity(), identity);
      assert.deepEqual(access.passwordLimits, passwordLimits);
      assert.equal(
        await access.recheck(),
        true,
        "unchanged verified identity remains usable",
      );
      const ticket = access.session.ticket();
      current = { ...identity, [field]: value };
      assert.equal(
        await access.recheck(),
        false,
        `${field} change requires fresh authentication`,
      );
      assert.equal(access.session.identity(), undefined);
      assert.equal(access.snapshot().identity, undefined);
      assert.equal(access.session.isCurrent(ticket), false);
    } finally {
      access.dispose();
    }
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
}
console.log(
  "DESKTOP_VERIFIED_IDENTITY_CHANGE: 7 owned HTTP cases PASS; no SQL/native claim",
);
