import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  CompanyRequestScope,
  companyQueryKey,
  staffAuthorityKey,
  staffAccessMatches,
  readStaffAccess,
} from "../packages/api-client/src/company.ts";
import { MemorySessionState } from "../packages/api-client/src/session.ts";

const scope = new CompanyRequestScope();
let oldReply;
const old = scope.run(
  "selected-company",
  () =>
    new Promise((resolve) => {
      oldReply = resolve;
    }),
);
scope.clear();
oldReply("late confirmed success");
assert.equal(await old, undefined);
let firstReply;
const first = scope.run(
  "search",
  () =>
    new Promise((resolve) => {
      firstReply = resolve;
    }),
);
const second = scope.run("search", async () => "new search");
firstReply("old search");
assert.equal(await first, undefined);
assert.equal(await second, "new search");
await assert.rejects(
  scope.run("active", async () => {
    throw new Error("REAL_FAILURE");
  }),
  /REAL_FAILURE/,
);

const context = {
  instanceId: "synthetic-instance",
  realmKey: "synthetic-realm",
  mode: "standalone",
  origin: "http://127.0.0.1:8237",
  timeoutMs: 1000,
};
function session(variant = {}, identity = {}) {
  const value = new MemorySessionState({ ...context, ...variant });
  assert(
    value.accept(value.ticket(), {
      token: "synthetic-proof-not-a-real-session",
      identity: {
        instance_id: value.context.instanceId,
        tenant_id: "synthetic-tenant",
        user_id: "synthetic-user",
        session_id: "synthetic-session",
        login_name: "synthetic-user",
        role: "recruiter",
        expires_at: new Date(Date.now() + 60000).toISOString(),
        ...identity,
      },
    }),
  );
  return value;
}
const primary = session();
const key = companyQueryKey(primary, "list", {
  q: "name",
  archived: false,
});
assert.equal(
  key,
  companyQueryKey(primary, "list", { archived: false, q: "name" }),
);
for (const variant of [
  session({ realmKey: "other-realm" }),
  session({ instanceId: "other-instance" }),
  session({ mode: "connected", origin: "https://synthetic.example.invalid" }),
  session({}, { tenant_id: "other-tenant" }),
  session({}, { user_id: "other-user" }),
  session({}, { session_id: "other-session" }),
  session({}, { role: "admin" }),
])
  assert.notEqual(
    key,
    companyQueryKey(variant, "list", {
      q: "name",
      archived: false,
    }),
  );
assert.notEqual(
  key,
  companyQueryKey(primary, "detail", { id: "different-record" }),
);
const generationKey = staffAuthorityKey(primary);
primary.clear();
assert.throws(() => companyQueryKey(primary, "list", {}), /SESSION_REQUIRED/);
const freshIdentity = session().identity();
primary.accept(primary.ticket(), {
  token: "synthetic-new-login",
  identity: freshIdentity,
});
assert.notEqual(staffAuthorityKey(primary), generationKey);
assert.equal(staffAccessMatches(primary, { identity: freshIdentity }), true);
for (const field of [
  "instance_id",
  "tenant_id",
  "user_id",
  "session_id",
  "role",
  "login_name",
  "expires_at",
])
  assert.equal(
    staffAccessMatches(primary, {
      identity: { ...freshIdentity, [field]: "different" },
    }),
    false,
  );

// Exercise the actual metadata helper against synthetic transport replies.
const metadataSession = session();
const access = {
  identity: metadataSession.identity(),
  permissions: ["company.read", "company.write"],
};
metadataSession.client = () => ({
  GET: async (path) => {
    assert.equal(path, "/staff/v1/access");
    return { data: access, response: new Response(null, { status: 200 }) };
  },
});
const accessAuthority = staffAuthorityKey(metadataSession);
assert.equal(
  await readStaffAccess(metadataSession, new AbortController().signal),
  access,
);
assert.equal(
  await readStaffAccess(metadataSession, new AbortController().signal),
  access,
);
assert.equal(
  staffAuthorityKey(metadataSession),
  accessAuthority,
  "valid periodic metadata leaves session authority stable",
);
metadataSession.client = () => ({
  GET: async () => ({ response: new Response(null, { status: 503 }) }),
});
await assert.rejects(
  readStaffAccess(metadataSession, new AbortController().signal),
  /STAFF_ACCESS_UNAVAILABLE/,
);
metadataSession.client = () => ({
  GET: async () => ({
    data: { ...access, identity: { ...access.identity, tenant_id: "other" } },
    response: new Response(null, { status: 200 }),
  }),
});
await assert.rejects(
  readStaffAccess(metadataSession, new AbortController().signal),
  /AUTHORITY_CHANGED/,
);
assert.equal(metadataSession.identity(), undefined);

const lateSession = session();
let releaseAccess;
lateSession.client = () => ({
  GET: () =>
    new Promise((resolve) => {
      releaseAccess = resolve;
    }),
});
const late = readStaffAccess(lateSession, new AbortController().signal);
lateSession.accept(lateSession.ticket(), {
  token: "synthetic-replacement",
  identity: { ...lateSession.identity(), role: "admin" },
});
releaseAccess({ data: access, response: new Response(null, { status: 200 }) });
await assert.rejects(late, /AUTHORITY_CHANGED/);
assert.equal(
  lateSession.identity().role,
  "admin",
  "old metadata cannot clear a newer same-generation identity",
);

let closed = 0;
const server = createServer((request, response) => {
  assert.equal(request.url, "/auth/v1/logout");
  assert.equal(
    request.headers.authorization,
    "Bearer synthetic-proof-not-a-real-session",
  );
  closed += 1;
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify({ confirmed: true }));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert(address && typeof address !== "string");
try {
  const logout = session({ origin: `http://127.0.0.1:${address.port}` });
  const request = logout.logout();
  assert.equal(logout.identity(), undefined);
  await request;
  assert.equal(
    closed,
    1,
    "actual independent close request survives old-request cancellation",
  );
} finally {
  await new Promise((resolve) => server.close(resolve));
}
console.log(
  "COMPANY_SCOPE_REALM_CANCEL_AND_HTTP_LOGOUT: PASS (unit supplement, not DB/native proof)",
);
