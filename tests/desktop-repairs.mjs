import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { DesktopAccess } from "../apps/desktop/src/companies/access.ts";
import {
  authorityLost,
  developmentProfile,
} from "../apps/desktop/src/refresh.ts";
import {
  localDateTimeOf,
  zonedTimestampOf,
} from "../apps/desktop/src/format.ts";
import { pdfUploadTimeoutMs } from "../apps/desktop/src/documents/timeouts.ts";
import {
  MAX_TRANSFER_TIMEOUT_MS,
  MemorySessionState,
} from "../packages/api-client/src/session.ts";
import {
  readStaffAccess,
  StaffAccessUnavailable,
} from "../packages/api-client/src/company.ts";
import { previewAllowed } from "../packages/ui/src/presentation.ts";

// Synthetic attestation only for development and test builds.
for (const profile of ["development", "test"])
  assert.equal(developmentProfile({ profile }), true);
for (const profile of ["standalone", "server", "connected"])
  assert.equal(developmentProfile({ profile }), false);

// Only 401/403/authority change discard a draft; outages do not.
assert.equal(authorityLost({ status: 401 }), true);
assert.equal(authorityLost({ status: 403 }), true);
assert.equal(
  authorityLost(new DOMException("AUTHORITY_CHANGED", "AbortError")),
  true,
);
for (const status of [0, 408, 429, 500, 503])
  assert.equal(authorityLost({ status }), false, `status ${status}`);
assert.equal(authorityLost(new Error("offline")), false);
assert.equal(authorityLost(new StaffAccessUnavailable(503)), false);
assert.equal(authorityLost(new StaffAccessUnavailable(403)), true);

// Web design preview: 404 (false) instead of throwing for unknown profiles.
assert.equal(previewAllowed("development"), true);
assert.equal(previewAllowed("test"), true);
for (const value of ["server", "standalone", "connected", undefined, "", 1])
  assert.equal(previewAllowed(value), false);

// The consent expiry input shows minutes; what it sends is an offset ISO timestamp.
const wire = zonedTimestampOf("2027-03-04T05:06:07");
assert.match(wire, /^2027-03-04T05:06:07[+-]\d{2}:\d{2}$/u);
assert.equal(localDateTimeOf(wire), "2027-03-04T05:06");
assert.equal(new Date(wire).getFullYear(), 2027);
assert.match(zonedTimestampOf("2027-03-04T05:06"), /T05:06:00[+-]/u);
for (const invalid of ["", "2027-02-30T10:00", "2027-03-04", "nonsense"])
  assert.equal(zonedTimestampOf(invalid), "");
assert.equal(localDateTimeOf("not a timestamp"), "");
assert.equal(localDateTimeOf(""), "");

// PDF bytes get their own, larger, bounded deadline.
assert.ok(pdfUploadTimeoutMs(0, 10_000) >= 120_000);
assert.ok(pdfUploadTimeoutMs(20 * 1024 * 1024, 10_000) > 600_000);
assert.equal(
  pdfUploadTimeoutMs(Number.MAX_SAFE_INTEGER, 10_000),
  MAX_TRANSFER_TIMEOUT_MS,
);
const transport = new MemorySessionState({
  instanceId: "synthetic-instance",
  realmKey: "synthetic-realm",
  mode: "standalone",
  origin: "http://127.0.0.1:9",
  timeoutMs: 1000,
});
assert.throws(
  () => transport.client({ timeoutMs: 0 }),
  /SESSION_TIMEOUT_INVALID/,
);
assert.throws(
  () => transport.client({ timeoutMs: MAX_TRANSFER_TIMEOUT_MS + 1 }),
  /SESSION_TIMEOUT_INVALID/,
);
assert.ok(transport.client({ timeoutMs: 600_000 }));

// Access lifecycle over owned HTTP.
const instance = randomUUID();
const realm = "synthetic-access-repairs";
const identity = {
  instance_id: instance,
  tenant_id: randomUUID(),
  user_id: randomUUID(),
  session_id: randomUUID(),
  login_name: "synthetic-employee",
  role: "recruiter",
  expires_at: new Date(Date.now() + 120_000).toISOString(),
};
let sessionStatus = 200;
let loginStatus = 200;
let loginError = { code: "LOGIN_REFUSED" };
let accessStatus = 200;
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
      }),
    );
  } else if (request.url === "/auth/v1/login") {
    response.statusCode = loginStatus;
    response.end(
      JSON.stringify(
        loginStatus === 200
          ? { token: "synthetic-owned-http-token", identity }
          : loginError,
      ),
    );
  } else if (request.url === "/auth/v1/session") {
    response.statusCode = sessionStatus;
    response.end(JSON.stringify(sessionStatus === 200 ? identity : {}));
  } else if (request.url === "/staff/v1/access") {
    response.statusCode = accessStatus;
    response.end("{}");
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
  company_ui: { session_recheck_ms: 60_000 },
};
try {
  // The connected realm is out of scope: accurate message, no request.
  const connected = new DesktopAccess({
    ...configuration,
    profile: "connected",
    execution_mode: "connected",
  });
  await connected.initialize();
  assert.equal(connected.snapshot().state, "error");
  assert.match(connected.snapshot().message, /chưa hỗ trợ đăng nhập/u);
  connected.dispose();

  // The installed copy signs in like the developer build once it has an administrator.
  const installed = new DesktopAccess({
    ...configuration,
    profile: "standalone",
  });
  await installed.initialize();
  assert.equal(installed.snapshot().state, "login");
  installed.dispose();

  const access = new DesktopAccess(configuration);
  try {
    await access.initialize();
    const loginPwd = "synthetic-unit-password-only";
    const credentialHint = /mật khẩu|tên đăng nhập|nhập sai/iu;

    // Wrong credentials (401) still explain themselves.
    loginStatus = 401;
    loginError = { code: "AUTH_DENIED" };
    await access.login("synthetic-employee", "wrong-password");
    const wrongPasswordMessage = access.snapshot().message;
    assert.equal(access.snapshot().state, "login");
    assert.match(wrongPasswordMessage, /Không đăng nhập được/u);
    assert.match(wrongPasswordMessage, /mật khẩu/u);

    // AUTH_BUSY (503) shows its own message and never blames credentials.
    loginStatus = 503;
    loginError = { code: "AUTH_BUSY" };
    const busyKeep = await access.login("synthetic-employee", loginPwd);
    assert.equal(busyKeep, false);
    const busyMessage = access.snapshot().message;
    assert.equal(access.snapshot().state, "login");
    assert.equal(access.snapshot().sessionLimit, false);
    assert.notEqual(busyMessage, wrongPasswordMessage);
    assert.doesNotMatch(busyMessage, credentialHint);

    // Other 5xx failures show a service outage distinct from 401 and AUTH_BUSY.
    let serviceErrorMessage = "";
    for (const [status, code] of [
      [503, "DATABASE_UNAVAILABLE"],
      [500, "INTERNAL_ERROR"],
    ]) {
      loginStatus = status;
      loginError = { code };
      const kept = await access.login("synthetic-employee", loginPwd);
      assert.equal(kept, false);
      serviceErrorMessage = access.snapshot().message;
      assert.equal(access.snapshot().state, "login");
      assert.equal(access.snapshot().sessionLimit, false);
      assert.notEqual(serviceErrorMessage, wrongPasswordMessage);
      assert.notEqual(serviceErrorMessage, busyMessage);
      assert.doesNotMatch(serviceErrorMessage, credentialHint);
    }

    // HTTP 429 rate limiting shows its own distinct message.
    loginStatus = 429;
    loginError = { code: "RATE_LIMITED" };
    const rateLimitKeep = await access.login("synthetic-employee", loginPwd);
    assert.equal(rateLimitKeep, false);
    const rateLimitMessage = access.snapshot().message;
    assert.equal(access.snapshot().state, "login");
    assert.equal(access.snapshot().sessionLimit, false);
    assert.notEqual(rateLimitMessage, wrongPasswordMessage);
    assert.notEqual(rateLimitMessage, busyMessage);
    assert.notEqual(rateLimitMessage, serviceErrorMessage);
    assert.doesNotMatch(rateLimitMessage, credentialHint);

    // AUTH_SESSION_LIMIT preserves sessionLimit=true for retry.
    loginStatus = 409;
    loginError = {
      code: "AUTH_SESSION_LIMIT",
      message: "Tài khoản đã mở đủ số phiên cho phép.",
    };
    const limitKeep = await access.login("synthetic-employee", loginPwd);
    assert.equal(limitKeep, true);
    assert.equal(access.snapshot().state, "login");
    assert.equal(access.snapshot().sessionLimit, true);

    loginStatus = 200;
    await access.login("synthetic-employee", loginPwd);
    assert.equal(access.snapshot().state, "active");

    // 503 and 429 keep the session and show a non-fatal message.
    for (const status of [503, 429, 500]) {
      sessionStatus = status;
      assert.equal(await access.recheck(), false);
      assert.deepEqual(
        access.session.identity(),
        identity,
        `${status} keeps session`,
      );
      assert.match(access.snapshot().message, /Kết nối gián đoạn/u);
    }
    sessionStatus = 200;
    assert.equal(await access.recheck(), true);
    assert.equal(access.snapshot().message, "");

    // Staff access outage keeps the status for the caller.
    accessStatus = 503;
    await assert.rejects(
      readStaffAccess(access.session, new AbortController().signal),
      (error) =>
        error instanceof StaffAccessUnavailable && error.status === 503,
    );
    accessStatus = 200;

    // A deliberate logout is not an error.
    await access.logout();
    assert.equal(access.snapshot().state, "login");
    assert.equal(access.snapshot().message, "");

    // An unexpected 401 on an active session explains itself.
    await access.login("synthetic-employee", "synthetic-unit-password-only");
    sessionStatus = 401;
    assert.equal(await access.recheck(), false);
    assert.equal(access.session.identity(), undefined);
    assert.equal(access.snapshot().state, "login");
    assert.match(access.snapshot().message, /Phiên đã đóng/u);
  } finally {
    access.dispose();
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
}
console.log(
  "DESKTOP_FRONTEND_REPAIRS: refresh interval, attestation profile, outage vs authority, preview gate, consent input, upload timeout, access lifecycle PASS",
);
