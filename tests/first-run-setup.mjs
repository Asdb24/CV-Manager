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
  SETUP_MESSAGES,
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
    bodies: [],
  };
  const identity = {
    instance_id: instance,
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "quantri",
    role: "admin",
    expires_at: new Date(Date.now() + 120_000).toISOString(),
  };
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
        return reply(200, { token: "synthetic-token", identity });
      if (request.url === "/auth/v1/session") return reply(200, identity);
      if (request.url === "/staff/v1/policies/defaults") {
        state.defaults += 1;
        const ids = Object.fromEntries(
          ["source", "consent", "retention", "erasure", "resource"].map((k) => [
            k,
            randomUUID(),
          ]),
        );
        return reply(200, { ...ids, created: Object.keys(ids) });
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
