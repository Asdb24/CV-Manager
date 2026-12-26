import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import {
  CompanyRequestScope,
  companyQueryKey,
  staffAuthorityKey,
  staffAccessMatches,
  readStaffAccess,
} from "../packages/api-client/src/company.ts";
import { MemorySessionState } from "../packages/api-client/src/session.ts";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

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

const h = HarnessReact.createElement;
globalThis.__CLIENT_CONFIGURATION__ ??= {
  profile: "test",
  realm_key: "synthetic-company-state",
  execution_mode: "standalone",
  api_origin: "http://127.0.0.1:1",
  request_timeout_ms: 1000,
  company_ui: { session_recheck_ms: 60_000 },
  document_upload: { progress_interval_ms: 1000 },
  batch_screening: { max_files: 20, progress_interval_ms: 1000 },
};
const { MemorySessionState: HarnessSessionState } = loadTsxModule(
  "packages/api-client/src/session.ts",
);
const { useCompanyWorkspace } = loadTsxModule(
  "apps/desktop/src/companies/use-workspace.ts",
);
const { CompanyEditorDialogs } = loadTsxModule(
  "apps/desktop/src/companies/editor-dialogs.tsx",
);
const { CompanyDetailCard } = loadTsxModule(
  "apps/desktop/src/companies/detail-card.tsx",
);
const { DeleteCompaniesDialog } = loadTsxModule(
  "apps/desktop/src/companies/delete-company.tsx",
);
const { CompanyWorkspace } = loadTsxModule(
  "apps/desktop/src/companies/workspace.tsx",
);
const { CompanyWorkspaceBanners } = loadTsxModule(
  "apps/desktop/src/companies/status-banners.tsx",
);
const { companyCommands, newCompanyCommand } = loadTsxModule(
  "apps/desktop/src/companies/commands.ts",
);
const { draftOf } = loadTsxModule("apps/desktop/src/companies/form.tsx");

const COMPANY_CONSTRAINTS = {
  name_characters: 200,
  location_characters: 200,
  email_characters: 160,
  phone_characters: 40,
  search_characters: 120,
  max_page_size: 50,
};

function readJson(request) {
  return new Promise((resolve) => {
    let text = "";
    request.on("data", (chunk) => {
      text += chunk;
    });
    request.on("end", () => {
      resolve(text ? JSON.parse(text) : null);
    });
  });
}

function makeCompanyRecord(overrides = {}) {
  return {
    id: "comp-1",
    name: "Công ty Mẫu A",
    office_location: "TP. Hồ Chí Minh",
    contact_email: "hr@mau.example",
    contact_phone: "0281234567",
    recruiter_owner_id: null,
    revision: 1,
    archived_at: null,
    ...overrides,
  };
}

function findButton(view, label) {
  return view.find((n) => n.type === "button" && n.text().trim() === label);
}

async function withArchiveWorkspace(initialCompany, options, run) {
  let currentCompany = makeCompanyRecord(initialCompany);
  let hasActivePositions = Boolean(options.hasActivePositions);
  const archivePosts = [];
  let detailGets = 0;
  let activeIdentity = null;

  const apiServer = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    response.setHeader("Content-Type", "application/json");
    if (request.method === "GET" && url.pathname === "/staff/v1/access") {
      response.end(
        JSON.stringify({
          identity: activeIdentity,
          permissions: ["company.read", "company.write"],
        }),
      );
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === "/staff/v1/company-owners"
    ) {
      response.end(JSON.stringify({ items: [], next_after: null }));
      return;
    }
    if (request.method === "GET" && url.pathname === "/staff/v1/companies") {
      response.end(
        JSON.stringify({
          items: [currentCompany],
          next_after: null,
          constraints: COMPANY_CONSTRAINTS,
        }),
      );
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === `/staff/v1/companies/${currentCompany.id}`
    ) {
      detailGets += 1;
      response.end(JSON.stringify(currentCompany));
      return;
    }
    if (
      request.method === "POST" &&
      url.pathname === `/staff/v1/companies/${currentCompany.id}/archive`
    ) {
      const body = await readJson(request);
      archivePosts.push({
        key: request.headers["idempotency-key"] ?? null,
        body,
      });
      if (body?.expected_revision !== currentCompany.revision) {
        response.statusCode = 409;
        response.end(
          JSON.stringify({
            code: "REVISION_CONFLICT",
            message: "Công ty vừa được cập nhật ở nơi khác.",
            field: null,
            action: null,
          }),
        );
        return;
      }
      if (currentCompany.archived_at !== null) {
        response.statusCode = 409;
        response.end(
          JSON.stringify({
            code: "COMPANY_ALREADY_ARCHIVED",
            message: "Công ty đã được lưu trữ.",
            field: null,
            action: null,
          }),
        );
        return;
      }
      if (hasActivePositions) {
        response.statusCode = 409;
        response.end(
          JSON.stringify({
            code: "COMPANY_ACTIVE_POSITIONS",
            message: "Không thể lưu trữ khi còn vị trí đang hoạt động.",
            field: null,
            action: null,
          }),
        );
        return;
      }
      currentCompany = {
        ...currentCompany,
        revision: currentCompany.revision + 1,
        archived_at: "2026-12-23T11:00:00Z",
      };
      response.end(
        JSON.stringify({
          company: currentCompany,
          duplicate_suggestions: [],
        }),
      );
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });

  await new Promise((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  const apiAddress = apiServer.address();
  assert(apiAddress && typeof apiAddress !== "string");
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-recruiter",
    role: "recruiter",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  activeIdentity = identity;
  const workspaceSession = new HarnessSessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-archive-conflict",
    mode: "standalone",
    origin: `http://127.0.0.1:${apiAddress.port}`,
    timeoutMs: 2000,
  });
  assert.equal(
    workspaceSession.accept(workspaceSession.ticket(), {
      token: "synthetic-archive-token",
      identity,
    }),
    true,
  );
  let latestWorkspace = null;

  function CompanyArchiveProbe() {
    const ws = useCompanyWorkspace({
      session: workspaceSession,
      selectedId: currentCompany.id,
      onSelect() {},
      blocked: false,
    });
    latestWorkspace = ws;
    if (!ws.editor || !ws.constraints || !ws.canWrite) return null;
    return h(CompanyEditorDialogs, {
      editor: ws.editor,
      constraints: ws.constraints,
      owners: ws.owners,
      ownerAfter: ws.ownerAfter,
      draft: ws.draft,
      setDraft: ws.setDraft,
      pending: ws.pending,
      uncertain: ws.uncertain,
      formError: ws.formError,
      conflict: ws.conflict,
      onSubmit: () => {
        void ws.submit();
      },
      onReapply: () => {
        void ws.submit(true);
      },
      onClose: ws.closeEditor,
      onReloadCompany: () => {
        ws.closeEditor();
        void ws.load();
      },
      onReloadConflict: ws.reloadConflict,
      onReloadEditConflict: ws.reloadEditConflict,
      onMoreOwners: () => {
        void ws.moreOwners();
      },
    });
  }

  const view = mount(CompanyArchiveProbe, {});
  try {
    await view.waitFor(
      () =>
        latestWorkspace?.canWrite === true &&
        latestWorkspace.constraints !== null &&
        !latestWorkspace.loading &&
        latestWorkspace.company?.id === currentCompany.id,
    );
    await run({
      view,
      workspace: () => latestWorkspace,
      archivePosts,
      detailGets: () => detailGets,
      setCompanyRecord: (next) => {
        currentCompany = makeCompanyRecord(next);
      },
      setHasActivePositions: (next) => {
        hasActivePositions = next;
      },
    });
  } finally {
    view.unmount();
    workspaceSession.clear();
    apiServer.closeAllConnections();
    await new Promise((resolve) => apiServer.close(resolve));
  }
}

// (a1) Archive dialog handles 409 revision conflict (rev 2 active) and archives rev 2 once it was read.
await withArchiveWorkspace(
  { id: "comp-1", name: "Công ty Mẫu A", revision: 1, archived_at: null },
  {},
  async ({ view, workspace, archivePosts, setCompanyRecord }) => {
    workspace().open("archive");
    await view.flush();
    assert.equal(findButton(view, "Lưu trữ")?.props.disabled, false);

    setCompanyRecord({
      id: "comp-1",
      name: "Công ty Mẫu A (bản 2)",
      office_location: "Hà Nội",
      revision: 2,
      archived_at: null,
    });
    findButton(view, "Lưu trữ").props.onClick();
    await view.waitFor(
      () => !workspace().pending && workspace().conflict?.revision === 2,
    );

    assert.ok(view.text().includes("Công ty đã có phiên bản mới."));
    assert.ok(view.text().includes("Công ty vừa được cập nhật ở nơi khác."));
    assert.equal(findButton(view, "Lưu trữ")?.props.disabled, true);

    findButton(view, "Tải lại").props.onClick();
    await view.flush();
    assert.ok(view.text().includes("Lưu trữ Công ty Mẫu A (bản 2)"));
    assert.equal(workspace().formError, null);
    findButton(view, "Lưu trữ").props.onClick();
    await view.waitFor(
      () =>
        workspace().editor === null &&
        !workspace().loading &&
        workspace().company?.archived_at !== null,
    );
    assert.equal(archivePosts.length, 2);
    assert.ok(archivePosts[0].key);
    assert.ok(archivePosts[1].key);
    assert.deepEqual(archivePosts[0].body, { expected_revision: 1 });
    assert.deepEqual(archivePosts[1].body, { expected_revision: 2 });
    assert.notEqual(archivePosts[1].key, archivePosts[0].key);
    assert.equal(workspace().successMessage, "Đã lưu trữ công ty.");
  },
);

// (a2) Background refresh bringing rev 2 active shows conflict, disables footer archive, and reload updates base to rev 2.
await withArchiveWorkspace(
  { id: "comp-1", name: "Công ty Mẫu B", revision: 1, archived_at: null },
  {},
  async ({ view, workspace, archivePosts, setCompanyRecord }) => {
    workspace().open("archive");
    await view.flush();

    setCompanyRecord({
      id: "comp-1",
      name: "Công ty Mẫu B (đã đổi tên)",
      revision: 2,
      archived_at: null,
    });
    globalThis.window.dispatchEvent({ type: "focus" });
    await view.waitFor(() => workspace().conflict?.revision === 2);

    assert.ok(view.text().includes("Công ty đã có phiên bản mới."));
    assert.equal(findButton(view, "Lưu trữ")?.props.disabled, true);
    const reloadBtn = findButton(view, "Tải lại");
    assert.ok(reloadBtn);

    reloadBtn.props.onClick();
    await view.flush();
    assert.equal(workspace().conflict, null);
    assert.equal(workspace().editor?.base?.revision, 2);
    assert.equal(view.text().includes("Công ty đã có phiên bản mới."), false);
    assert.ok(view.text().includes("Lưu trữ Công ty Mẫu B (đã đổi tên)"));
    assert.equal(findButton(view, "Lưu trữ")?.props.disabled, false);

    findButton(view, "Lưu trữ").props.onClick();
    await view.waitFor(
      () =>
        workspace().editor === null &&
        !workspace().loading &&
        workspace().company?.archived_at !== null,
    );
    assert.equal(archivePosts.length, 1);
    assert.deepEqual(archivePosts[0].body, { expected_revision: 2 });
  },
);

// (b) 409 COMPANY_ACTIVE_POSITIONS with unchanged rev 1 does not set conflict and keeps archive retryable.
await withArchiveWorkspace(
  { id: "comp-1", name: "Công ty Còn Vị Trí", revision: 1, archived_at: null },
  { hasActivePositions: true },
  async ({
    view,
    workspace,
    archivePosts,
    detailGets,
    setHasActivePositions,
  }) => {
    workspace().open("archive");
    await view.flush();
    const getsBefore = detailGets();

    findButton(view, "Lưu trữ").props.onClick();
    await view.waitFor(
      () =>
        !workspace().pending &&
        workspace().formError?.code === "COMPANY_ACTIVE_POSITIONS",
    );

    assert.equal(detailGets(), getsBefore + 1);
    assert.equal(workspace().conflict, null);
    assert.equal(view.text().includes("Công ty đã có phiên bản mới."), false);
    assert.ok(
      view.text().includes("Không thể lưu trữ khi còn vị trí đang hoạt động."),
    );
    assert.equal(findButton(view, "Lưu trữ")?.props.disabled, false);

    setHasActivePositions(false);
    findButton(view, "Lưu trữ").props.onClick();
    await view.waitFor(
      () =>
        workspace().editor === null &&
        !workspace().loading &&
        workspace().company?.archived_at !== null,
    );
    assert.equal(archivePosts.length, 2);
    assert.ok(archivePosts[0].key);
    assert.ok(archivePosts[1].key);
    assert.deepEqual(archivePosts[0].body, { expected_revision: 1 });
    assert.deepEqual(archivePosts[1].body, { expected_revision: 1 });
    assert.notEqual(archivePosts[1].key, archivePosts[0].key);
    assert.equal(workspace().successMessage, "Đã lưu trữ công ty.");
  },
);

// (c) Conflict where rev 2 is already archived informs the user and blocks archiving again.
await withArchiveWorkspace(
  { id: "comp-1", name: "Công ty Đã Lưu Trữ", revision: 1, archived_at: null },
  {},
  async ({ view, workspace, archivePosts, setCompanyRecord }) => {
    workspace().open("archive");
    await view.flush();

    setCompanyRecord({
      id: "comp-1",
      name: "Công ty Đã Lưu Trữ",
      revision: 2,
      archived_at: "2026-12-23T10:30:00Z",
    });
    findButton(view, "Lưu trữ").props.onClick();
    await view.waitFor(
      () => !workspace().pending && workspace().conflict?.revision === 2,
    );

    assert.ok(view.text().includes("Công ty đã có phiên bản mới."));
    assert.equal(findButton(view, "Lưu trữ")?.props.disabled, true);

    const reloadBtn = findButton(view, "Tải lại");
    assert.ok(reloadBtn);
    reloadBtn.props.onClick();
    await view.flush();

    assert.equal(workspace().conflict, null);
    assert.equal(workspace().editor?.base?.revision, 2);
    assert.notEqual(workspace().editor?.base?.archived_at, null);
    assert.ok(view.text().includes("Công ty này đã được lưu trữ."));
    assert.equal(findButton(view, "Lưu trữ")?.props.disabled, true);
    assert.equal(archivePosts.length, 1);
  },
);

async function withDeleteWorkspace(initialCompany, options, run) {
  let currentCompany = makeCompanyRecord(initialCompany);
  let deletedOnServer = false;
  const previewPosts = [];
  const deletePosts = [];
  const permissions = options.permissions ?? [
    "company.read",
    "company.write",
    "staff.manage",
  ];
  const role =
    options.role ??
    (permissions.includes("staff.manage") ? "admin" : "recruiter");
  let activeIdentity = null;

  const apiServer = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    response.setHeader("Content-Type", "application/json");
    if (request.method === "GET" && url.pathname === "/staff/v1/access") {
      response.end(
        JSON.stringify({
          identity: activeIdentity,
          permissions,
        }),
      );
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === "/staff/v1/company-owners"
    ) {
      response.end(JSON.stringify({ items: [], next_after: null }));
      return;
    }
    if (request.method === "GET" && url.pathname === "/staff/v1/companies") {
      response.end(
        JSON.stringify({
          items: deletedOnServer ? [] : [currentCompany],
          next_after: null,
          constraints: COMPANY_CONSTRAINTS,
        }),
      );
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === `/staff/v1/companies/${currentCompany.id}`
    ) {
      if (deletedOnServer) {
        response.statusCode = 404;
        response.end(
          JSON.stringify({
            code: "COMPANY_NOT_FOUND",
            message: "Không tìm thấy công ty trong phạm vi được phép.",
            field: null,
            action: null,
          }),
        );
        return;
      }
      response.end(JSON.stringify(currentCompany));
      return;
    }
    if (
      request.method === "POST" &&
      url.pathname === "/staff/v1/companies/delete-preview"
    ) {
      const body = await readJson(request);
      previewPosts.push(body);
      response.end(
        JSON.stringify({
          companies: deletedOnServer
            ? []
            : [
                {
                  id: currentCompany.id,
                  name: currentCompany.name,
                  revision: currentCompany.revision,
                  positions: 0,
                  applications: 0,
                  unsupported: false,
                },
              ],
          totals: {
            positions: 0,
            applications: 0,
            screening_runs: 0,
            assessments: 0,
            ai_proposals: 0,
            messages: 0,
            people: 0,
          },
          leaving: [],
        }),
      );
      return;
    }
    if (
      request.method === "POST" &&
      url.pathname === `/staff/v1/companies/${currentCompany.id}/delete`
    ) {
      const body = await readJson(request);
      const entry = {
        key: request.headers["idempotency-key"] ?? null,
        body,
      };
      deletePosts.push(entry);
      await options.onDeleteRequest(request, response, {
        ...entry,
        attempt: deletePosts.length,
        company: currentCompany,
        markDeleted: () => {
          deletedOnServer = true;
        },
      });
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });

  await new Promise((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  const apiAddress = apiServer.address();
  assert(apiAddress && typeof apiAddress !== "string");
  const identity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: role === "admin" ? "synthetic-admin" : "synthetic-recruiter",
    role,
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  activeIdentity = identity;
  const workspaceSession = new HarnessSessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-company-delete",
    mode: "standalone",
    origin: `http://127.0.0.1:${apiAddress.port}`,
    timeoutMs: 2000,
  });
  assert.equal(
    workspaceSession.accept(workspaceSession.ticket(), {
      token: "synthetic-delete-token",
      identity,
    }),
    true,
  );
  let latestWorkspace = null;
  let latestSelectedId = currentCompany.id;

  function CompanyDeleteProbe() {
    const [selectedId, setSelectedId] = HarnessReact.useState(
      currentCompany.id,
    );
    const [deleting, setDeleting] = HarnessReact.useState(null);
    latestSelectedId = selectedId;
    const ws = useCompanyWorkspace({
      session: workspaceSession,
      selectedId,
      onSelect(next) {
        setSelectedId(next);
      },
      blocked: false,
    });
    latestWorkspace = ws;
    return h(
      "div",
      null,
      h(CompanyWorkspaceBanners, {
        presentation: "companies",
        selectedId,
        company: ws.company,
        headerRef: ws.header,
        canRead: ws.canRead,
        canWrite: ws.canWrite,
        accessLoading: ws.accessLoading,
        actionProps: ws.actionProps,
        onOpenCreate() {
          ws.open("create");
        },
        showPendingNotice: ws.showPendingNotice,
        pendingNoticeId: ws.pendingNoticeId,
        resumeWaiting: ws.resumeWaiting,
        onResumePending() {},
        successMessage: ws.successMessage,
        stale: ws.stale,
        suggestions: ws.suggestions,
        failure: ws.failure,
        onReloadAll() {
          void ws.loadAccess();
          void ws.load();
        },
        onReloadAccess() {
          void ws.loadAccess();
        },
      }),
      selectedId && ws.company
        ? h(CompanyDetailCard, {
            company: ws.company,
            owners: ws.owners,
            canWrite: ws.canWrite,
            actionProps: ws.actionProps,
            onOpen: ws.open,
            onDelete: ws.canDelete
              ? () => {
                  setDeleting([{ id: ws.company.id, label: ws.company.name }]);
                }
              : undefined,
          })
        : null,
      deleting
        ? h(DeleteCompaniesDialog, {
            session: workspaceSession,
            targets: deleting,
            onClose(ids) {
              setDeleting(null);
              ws.deleted(ids);
            },
            onReload() {
              void ws.load();
            },
          })
        : null,
    );
  }

  const view = mount(CompanyDeleteProbe, {});
  try {
    await view.waitFor(
      () =>
        latestWorkspace?.canRead === true &&
        latestWorkspace.constraints !== null &&
        !latestWorkspace.loading &&
        latestWorkspace.company?.id === currentCompany.id,
    );
    await run({
      view,
      session: workspaceSession,
      workspace: () => latestWorkspace,
      selectedId: () => latestSelectedId,
      previewPosts,
      deletePosts,
    });
  } finally {
    view.unmount();
    workspaceSession.clear();
    apiServer.closeAllConnections();
    await new Promise((resolve) => apiServer.close(resolve));
  }
}

// (d1) Recruiter does not see the permanent delete button on active or archived companies.
for (const archived_at of [null, "2026-12-23T10:00:00Z"]) {
  await withDeleteWorkspace(
    { id: "comp-1", name: "Công ty Nhân Viên", revision: 1, archived_at },
    {
      role: "recruiter",
      permissions: ["company.read", "company.write"],
      onDeleteRequest: (_req, res) => {
        res.statusCode = 403;
        res.end("{}");
      },
    },
    async ({ view, workspace }) => {
      assert.equal(workspace().canDelete, false);
      assert.equal(findButton(view, "Xóa vĩnh viễn công ty"), null);
    },
  );
}

// (d2) Admin sees the delete button on active and archived companies, disabled while another command is unresolved.
for (const archived_at of [null, "2026-12-23T10:00:00Z"]) {
  await withDeleteWorkspace(
    { id: "comp-1", name: "Công ty Quản Trị", revision: 1, archived_at },
    {
      onDeleteRequest: (_req, res) => {
        res.statusCode = 200;
        res.end(JSON.stringify({ id: "comp-1", replayed: false }));
      },
    },
    async ({ view, session, workspace }) => {
      assert.equal(workspace().canDelete, true);
      const btn = findButton(view, "Xóa vĩnh viễn công ty");
      assert.ok(btn);
      assert.equal(btn.props.disabled, false);

      const pendingCmd = newCompanyCommand(
        session,
        "archive",
        workspace().company,
        draftOf(workspace().company),
      );
      companyCommands(session).set(pendingCmd.target, pendingCmd);
      view.rerender({});
      await view.flush();

      const disabledBtn = findButton(view, "Xóa vĩnh viễn công ty");
      assert.ok(disabledBtn);
      assert.equal(disabledBtn.props.disabled, true);
    },
  );
}

// (d3) Submit stays blocked until XÓA is typed, and 409 COMPANY_CONTENTS_CHANGED shows its Vietnamese text.
await withDeleteWorkspace(
  {
    id: "comp-1",
    name: "Công ty Đã Có Vị Trí",
    revision: 1,
    archived_at: null,
  },
  {
    onDeleteRequest: (_req, res) => {
      res.statusCode = 409;
      res.end(
        JSON.stringify({
          code: "COMPANY_CONTENTS_CHANGED",
          message:
            "Công ty vừa có thêm vị trí hoặc hồ sơ ứng tuyển. Xem lại số liệu rồi xác nhận lại.",
          field: null,
          action: "reload_current_revision",
        }),
      );
    },
  },
  async ({ view, selectedId, previewPosts, deletePosts }) => {
    findButton(view, "Xóa vĩnh viễn công ty").props.onClick();
    await view.waitFor(() => view.find((n) => n.type === "input") !== null);

    const dialog = view.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    assert.ok(dialog.text().includes("Không thể hoàn tác"));
    assert.ok(dialog.text().includes("Công ty này chưa có vị trí nào"));
    assert.ok(dialog.text().includes("sao lưu"));

    const submitBtn = () =>
      view.find((n) => n.type === "button" && n.props.type === "submit");
    assert.equal(submitBtn()?.text().trim(), "Xóa công ty");
    assert.equal(submitBtn()?.props.disabled, true);

    const input = view.find((n) => n.type === "input");
    assert.ok(input);
    input.props.onChange({ target: { value: "XO" } });
    await view.flush();
    assert.equal(submitBtn()?.props.disabled, true);

    input.props.onChange({ target: { value: "XÓA" } });
    await view.flush();
    assert.equal(submitBtn()?.props.disabled, false);

    const form = view.find(
      (n) =>
        n.type === "form" && n.props.className?.includes("company-delete-form"),
    );
    assert.ok(form);
    form.props.onSubmit({ preventDefault() {} });

    await view.waitFor(
      () =>
        deletePosts.length === 1 &&
        view
          .text()
          .includes(
            "Công ty vừa có thêm vị trí hoặc hồ sơ ứng tuyển. Xem lại số liệu rồi xác nhận lại.",
          ),
    );
    assert.equal(previewPosts.length, 2);
    assert.equal(selectedId(), "comp-1");
  },
);

// (d4) Lost answer (503) retries via Tiếp tục xóa with the exact same Idempotency-Key and body.
await withDeleteWorkspace(
  {
    id: "comp-1",
    name: "Công ty Mất Phản Hồi",
    revision: 1,
    archived_at: null,
  },
  {
    onDeleteRequest: (_req, res, { attempt, markDeleted }) => {
      if (attempt === 1) {
        res.statusCode = 503;
        res.end(
          JSON.stringify({
            code: "DATABASE_UNAVAILABLE",
            message:
              "Chưa hoàn tất thao tác. Kiểm tra kết nối và thử lại cùng khóa thao tác.",
            field: null,
            action: "retry_same_key",
          }),
        );
        return;
      }
      markDeleted();
      res.statusCode = 200;
      res.end(JSON.stringify({ id: "comp-1", replayed: true }));
    },
  },
  async ({ view, workspace, selectedId, previewPosts, deletePosts }) => {
    findButton(view, "Xóa vĩnh viễn công ty").props.onClick();
    await view.waitFor(() => view.find((n) => n.type === "input") !== null);

    const input = view.find((n) => n.type === "input");
    input.props.onChange({ target: { value: "xoa" } });
    await view.flush();

    view
      .find(
        (n) =>
          n.type === "form" &&
          n.props.className?.includes("company-delete-form"),
      )
      .props.onSubmit({ preventDefault() {} });

    await view.waitFor(
      () =>
        deletePosts.length === 1 &&
        findButton(view, "Tiếp tục xóa") !== null &&
        view.find((n) => n.props.role === "alert") !== null,
    );
    findButton(view, "Tiếp tục xóa").props.onClick();
    await view.flush();

    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 1 công ty."),
    );
    findButton(view, "Đóng").props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        selectedId() === null &&
        !workspace().loading &&
        workspace().company === null,
    );
    assert.equal(previewPosts.length, 2);
    assert.equal(deletePosts.length, 2);
    assert.ok(deletePosts[0].key);
    assert.equal(deletePosts[1].key, deletePosts[0].key);
    assert.deepEqual(deletePosts[0].body, {
      expected_revision: 1,
      positions: 0,
      applications: 0,
    });
    assert.deepEqual(deletePosts[1].body, {
      expected_revision: 1,
      positions: 0,
      applications: 0,
    });
    assert.equal(workspace().successMessage, "Đã xóa vĩnh viễn công ty.");
    assert.ok(view.text().includes("Đã xóa vĩnh viễn công ty."));
    assert.deepEqual(workspace().page?.items, []);
  },
);

// (d5) 404 COMPANY_NOT_FOUND is treated as already deleted and opens the list with the success message.
await withDeleteWorkspace(
  {
    id: "comp-1",
    name: "Công ty Đã Xóa Trước",
    revision: 1,
    archived_at: null,
  },
  {
    onDeleteRequest: (_req, res, { markDeleted }) => {
      markDeleted();
      res.statusCode = 404;
      res.end(
        JSON.stringify({
          code: "COMPANY_NOT_FOUND",
          message: "Không tìm thấy công ty trong phạm vi được phép.",
          field: null,
          action: null,
        }),
      );
    },
  },
  async ({ view, workspace, selectedId, deletePosts }) => {
    findButton(view, "Xóa vĩnh viễn công ty").props.onClick();
    await view.waitFor(() => view.find((n) => n.type === "input") !== null);

    const input = view.find((n) => n.type === "input");
    input.props.onChange({ target: { value: "XÓA" } });
    await view.flush();

    view
      .find(
        (n) =>
          n.type === "form" &&
          n.props.className?.includes("company-delete-form"),
      )
      .props.onSubmit({ preventDefault() {} });

    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 1 công ty."),
    );
    findButton(view, "Đóng").props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        selectedId() === null &&
        !workspace().loading &&
        workspace().company === null,
    );
    assert.equal(deletePosts.length, 1);
    assert.equal(workspace().successMessage, "Đã xóa vĩnh viễn công ty.");
    assert.ok(view.text().includes("Đã xóa vĩnh viễn công ty."));
  },
);

// (d7) Toggling blocked true->false mid-delete keeps the dialog, progress and report intact; switching authority closes it.
{
  const compA = makeCompanyRecord({
    id: "comp-a",
    name: "Công ty Giữ Hộp Thoại",
  });
  let deletedA = false;
  let activeIdentity = null;
  let releaseDelete;
  let deleteStarted;
  const deleteArrived = new Promise((resolve) => {
    deleteStarted = resolve;
  });
  const apiServer = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    response.setHeader("Content-Type", "application/json");
    if (request.method === "GET" && url.pathname === "/staff/v1/access") {
      response.end(
        JSON.stringify({
          identity: activeIdentity,
          permissions: ["company.read", "company.write", "staff.manage"],
        }),
      );
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === "/staff/v1/company-owners"
    ) {
      response.end(JSON.stringify({ items: [], next_after: null }));
      return;
    }
    if (request.method === "GET" && url.pathname === "/staff/v1/companies") {
      response.end(
        JSON.stringify({
          items: deletedA ? [] : [compA],
          next_after: null,
          constraints: COMPANY_CONSTRAINTS,
        }),
      );
      return;
    }
    if (
      request.method === "POST" &&
      url.pathname === "/staff/v1/companies/delete-preview"
    ) {
      response.end(
        JSON.stringify({
          companies: [
            {
              id: compA.id,
              name: compA.name,
              revision: 1,
              positions: 0,
              applications: 0,
              unsupported: false,
            },
          ],
          totals: {
            positions: 0,
            applications: 0,
            screening_runs: 0,
            assessments: 0,
            ai_proposals: 0,
            messages: 0,
            people: 0,
          },
          leaving: [],
        }),
      );
      return;
    }
    if (
      request.method === "POST" &&
      url.pathname === `/staff/v1/companies/${compA.id}/delete`
    ) {
      deleteStarted();
      await new Promise((resolve) => {
        releaseDelete = resolve;
      });
      deletedA = true;
      response.end(JSON.stringify({ id: compA.id, replayed: false }));
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });
  await new Promise((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  const apiAddress = apiServer.address();
  assert(apiAddress && typeof apiAddress !== "string");
  activeIdentity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "admin-blocked",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const blockedSession = new HarnessSessionState({
    instanceId: activeIdentity.instance_id,
    realmKey: "synthetic-blocked-dialog",
    mode: "standalone",
    origin: `http://127.0.0.1:${apiAddress.port}`,
    timeoutMs: 2000,
  });
  blockedSession.accept(blockedSession.ticket(), {
    token: "synthetic-blocked-token",
    identity: activeIdentity,
  });

  const baseProps = {
    session: blockedSession,
    access: { recheck: async () => true },
    selectedId: null,
    onSelect: () => {},
    blocked: false,
    presentation: "companies",
    onOpenPosition: () => {},
  };
  try {
    const view = mount(CompanyWorkspace, baseProps);
    try {
      await view.waitFor(() =>
        view.find((n) => n.props["aria-label"] === `Chọn ${compA.name}`),
      );
      view
        .find((n) => n.props["aria-label"] === `Chọn ${compA.name}`)
        .props.onClick();
      await view.flush();
      findButton(view, "Xóa 1 công ty").props.onClick();
      // The list's search form is on the screen too: look for the dialog's own form and field.
      const deleteForm = () =>
        view.find((n) => n.props.className?.includes("company-delete-form"));
      await view.waitFor(() => deleteForm() !== null);

      view
        .findAll((n) => n.type === "input")
        .at(-1)
        .props.onChange({
          target: { value: "XÓA" },
        });
      await view.flush();
      deleteForm().props.onSubmit({
        preventDefault() {},
      });
      await deleteArrived;
      await view.flush();

      // Flip blocked true -> false mid-run: dialog and progress must remain mounted!
      view.rerender({ ...baseProps, blocked: true });
      await view.flush();
      assert.ok(view.find((n) => n.props.role === "dialog"));
      assert.ok(view.text().includes("Đang xóa 1 trên 1 công ty"));

      releaseDelete();
      await view.waitFor(() =>
        view.text().includes("Đã xóa vĩnh viễn 1 công ty."),
      );

      view.rerender({ ...baseProps, blocked: false });
      await view.flush();
      assert.ok(view.find((n) => n.props.role === "dialog"));
      assert.ok(view.text().includes("Đã xóa vĩnh viễn 1 công ty."));

      findButton(view, "Đóng").props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.find((n) => n.props.role === "dialog") === null &&
          view.text().includes("Đã xóa vĩnh viễn công ty."),
      );
      assert.equal(view.text().includes("Đã chọn"), false);
    } finally {
      releaseDelete?.();
      view.unmount();
    }

    // Switching authority (another logged-in account) immediately closes an open delete dialog.
    deletedA = false;
    const nextIdentity = {
      ...activeIdentity,
      user_id: randomUUID(),
      session_id: randomUUID(),
      login_name: "admin-other",
    };
    const authView = mount(CompanyWorkspace, baseProps);
    try {
      await authView.waitFor(() =>
        authView.find((n) => n.props["aria-label"] === `Chọn ${compA.name}`),
      );
      authView
        .find((n) => n.props["aria-label"] === `Chọn ${compA.name}`)
        .props.onClick();
      await authView.flush();
      findButton(authView, "Xóa 1 công ty").props.onClick();
      await authView.waitFor(
        () => authView.find((n) => n.props.role === "dialog") !== null,
      );

      activeIdentity = nextIdentity;
      blockedSession.clear();
      blockedSession.accept(blockedSession.ticket(), {
        token: "synthetic-other-token",
        identity: nextIdentity,
      });
      authView.rerender({ ...baseProps });
      await authView.flush();
      assert.equal(
        authView.find((n) => n.props.role === "dialog"),
        null,
      );
    } finally {
      authView.unmount();
    }
  } finally {
    blockedSession.clear();
    apiServer.closeAllConnections();
    await new Promise((resolve) => apiServer.close(resolve));
  }
}

// (d8) Closing after a lost-reply 503 reloads the company page so a committed deletion becomes 404 instead of stale data.
await withDeleteWorkspace(
  {
    id: "comp-1",
    name: "Công ty Mất Kết Nối Sau Xóa",
    revision: 1,
    archived_at: null,
  },
  {
    onDeleteRequest: (_req, res, { markDeleted }) => {
      markDeleted();
      res.statusCode = 503;
      res.end(
        JSON.stringify({
          code: "DATABASE_UNAVAILABLE",
          message: "Mất kết nối sau khi gửi.",
          field: null,
          action: "retry_same_key",
        }),
      );
    },
  },
  async ({ view, workspace }) => {
    findButton(view, "Xóa vĩnh viễn công ty").props.onClick();
    await view.waitFor(() => view.find((n) => n.type === "input") !== null);

    view
      .find((n) => n.type === "input")
      .props.onChange({ target: { value: "XÓA" } });
    await view.flush();
    view
      .find(
        (n) =>
          n.type === "form" &&
          n.props.className?.includes("company-delete-form"),
      )
      .props.onSubmit({ preventDefault() {} });

    await view.waitFor(
      () =>
        view.text().includes("Mất kết nối sau khi gửi.") &&
        findButton(view, "Đóng") !== null,
    );
    findButton(view, "Đóng").props.onClick();
    await view.flush();

    await view.waitFor(
      () =>
        !workspace().loading &&
        workspace().company === null &&
        workspace().failure?.code === "COMPANY_NOT_FOUND",
    );
    assert.ok(
      view.text().includes("Không tìm thấy công ty trong phạm vi được phép."),
    );
  },
);

// (d9) Deleting the only company on page 2 from its own page resets paging so the next list request omits `after`.
{
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const compP1 = makeCompanyRecord({
    id: "comp-p1",
    name: "Công ty Trang 1",
  });
  const compP2 = makeCompanyRecord({
    id: "comp-p2",
    name: "Công ty Trang 2",
  });
  let deletedP2 = false;
  const listAfters = [];
  let activeIdentity = null;
  const apiServer = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    response.setHeader("Content-Type", "application/json");
    if (request.method === "GET" && url.pathname === "/staff/v1/access") {
      response.end(
        JSON.stringify({
          identity: activeIdentity,
          permissions: ["company.read", "company.write", "staff.manage"],
        }),
      );
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === "/staff/v1/company-owners"
    ) {
      response.end(JSON.stringify({ items: [], next_after: null }));
      return;
    }
    if (request.method === "GET" && url.pathname === "/staff/v1/companies") {
      const after = url.searchParams.get("after");
      listAfters.push(after);
      if (after === "cursor-p2") {
        response.end(
          JSON.stringify({
            items: deletedP2 ? [] : [compP2],
            next_after: null,
            constraints: COMPANY_CONSTRAINTS,
          }),
        );
        return;
      }
      response.end(
        JSON.stringify({
          items: [compP1],
          next_after: deletedP2 ? null : "cursor-p2",
          constraints: COMPANY_CONSTRAINTS,
        }),
      );
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === `/staff/v1/companies/${compP2.id}`
    ) {
      if (deletedP2) {
        response.statusCode = 404;
        response.end(
          JSON.stringify({
            code: "COMPANY_NOT_FOUND",
            message: "Không tìm thấy công ty trong phạm vi được phép.",
            field: null,
            action: null,
          }),
        );
        return;
      }
      response.end(JSON.stringify(compP2));
      return;
    }
    if (
      request.method === "POST" &&
      url.pathname === "/staff/v1/companies/delete-preview"
    ) {
      response.end(
        JSON.stringify({
          companies: [
            {
              id: compP2.id,
              name: compP2.name,
              revision: compP2.revision,
              positions: 0,
              applications: 0,
              unsupported: false,
            },
          ],
          totals: {
            positions: 0,
            applications: 0,
            screening_runs: 0,
            assessments: 0,
            ai_proposals: 0,
            messages: 0,
            people: 0,
          },
          leaving: [],
        }),
      );
      return;
    }
    if (
      request.method === "POST" &&
      url.pathname === `/staff/v1/companies/${compP2.id}/delete`
    ) {
      deletedP2 = true;
      response.end(JSON.stringify({ id: compP2.id, replayed: false }));
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });
  await new Promise((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  const apiAddress = apiServer.address();
  assert(apiAddress && typeof apiAddress !== "string");
  activeIdentity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "admin-page2-delete",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const pageSession = new HarnessSessionState({
    instanceId: activeIdentity.instance_id,
    realmKey: "synthetic-page2-delete",
    mode: "standalone",
    origin: `http://127.0.0.1:${apiAddress.port}`,
    timeoutMs: 2000,
  });
  pageSession.accept(pageSession.ticket(), {
    token: "synthetic-page2-token",
    identity: activeIdentity,
  });

  function CompanyPage2Probe() {
    const [selectedId, setSelectedId] = HarnessReact.useState(null);
    return h(CompanyWorkspace, {
      session: pageSession,
      access: { recheck: async () => true },
      selectedId,
      onSelect: setSelectedId,
      blocked: false,
      presentation: "companies",
      onOpenPosition: () => {},
    });
  }

  clearScreenMemory();
  const view = mount(CompanyPage2Probe, {});
  let remountView = null;
  try {
    await view.waitFor(() => view.text().includes(compP1.name));
    findButton(view, "Trang tiếp").props.onClick();
    await view.waitFor(
      () =>
        listAfters.at(-1) === "cursor-p2" && view.text().includes(compP2.name),
    );

    const openP2 = view.find(
      (n) => n.type === "a" && n.text().trim() === compP2.name,
    );
    assert.ok(openP2);
    openP2.props.onClick({ preventDefault() {} });
    await view.waitFor(() => findButton(view, "Xóa vĩnh viễn công ty"));

    findButton(view, "Xóa vĩnh viễn công ty").props.onClick();
    const deleteForm = () =>
      view.find((n) => n.props.className?.includes("company-delete-form"));
    await view.waitFor(() => deleteForm() !== null);

    view
      .findAll((n) => n.type === "input")
      .at(-1)
      .props.onChange({ target: { value: "XÓA" } });
    await view.flush();
    deleteForm().props.onSubmit({ preventDefault() {} });
    await view.waitFor(() =>
      view.text().includes("Đã xóa vĩnh viễn 1 công ty."),
    );

    const countBeforeClose = listAfters.length;
    findButton(view, "Đóng").props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        listAfters.length > countBeforeClose &&
        view.text().includes(compP1.name),
    );
    assert.equal(listAfters.at(-1), null);
    assert.equal(
      view.text().includes("Chưa có công ty trong danh sách"),
      false,
    );

    view.unmount();
    const countBeforeRemount = listAfters.length;
    remountView = mount(CompanyPage2Probe, {});
    await remountView.waitFor(
      () =>
        listAfters.length > countBeforeRemount &&
        remountView.text().includes(compP1.name),
    );
    assert.equal(listAfters.at(-1), null);
  } finally {
    view.unmount();
    remountView?.unmount();
    clearScreenMemory();
    pageSession.clear();
    apiServer.closeAllConnections();
    await new Promise((resolve) => apiServer.close(resolve));
  }
}

// (d10) Archiving or renaming a selected company out of the current filter clears it from SelectionBar.
for (const action of ["archive", "rename"]) {
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  let companyRecord = makeCompanyRecord({
    id: "comp-alpha",
    name: "Alpha Tech",
    revision: 1,
    archived_at: null,
  });
  let activeIdentity = null;
  const listQueries = [];
  const apiServer = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    response.setHeader("Content-Type", "application/json");
    if (request.method === "GET" && url.pathname === "/staff/v1/access") {
      response.end(
        JSON.stringify({
          identity: activeIdentity,
          permissions: ["company.read", "company.write", "staff.manage"],
        }),
      );
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === "/staff/v1/company-owners"
    ) {
      response.end(JSON.stringify({ items: [], next_after: null }));
      return;
    }
    if (request.method === "GET" && url.pathname === "/staff/v1/companies") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      listQueries.push(url.searchParams.get("q") ?? "");
      const includeArchived =
        url.searchParams.get("include_archived") === "true";
      const matches =
        (includeArchived || companyRecord.archived_at === null) &&
        (q === "" || companyRecord.name.toLowerCase().includes(q));
      response.end(
        JSON.stringify({
          items: matches ? [companyRecord] : [],
          next_after: null,
          constraints: COMPANY_CONSTRAINTS,
        }),
      );
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === `/staff/v1/companies/${companyRecord.id}`
    ) {
      response.end(JSON.stringify(companyRecord));
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === `/staff/v1/companies/${companyRecord.id}/positions`
    ) {
      response.end(
        JSON.stringify({
          items: [],
          next_after: null,
          limit: 20,
          constraints: {
            version: "v1",
            title_characters: 200,
            jd_content_characters: 20000,
            jd_source_characters: 500,
            page_size: 20,
            max_page_size: 200,
            search_characters: 120,
          },
        }),
      );
      return;
    }
    if (
      request.method === "POST" &&
      url.pathname === `/staff/v1/companies/${companyRecord.id}/archive`
    ) {
      companyRecord = {
        ...companyRecord,
        revision: companyRecord.revision + 1,
        archived_at: "2026-12-25T10:00:00Z",
      };
      response.end(
        JSON.stringify({
          company: companyRecord,
          duplicate_suggestions: [],
          replayed: false,
        }),
      );
      return;
    }
    if (
      request.method === "POST" &&
      url.pathname === `/staff/v1/companies/${companyRecord.id}`
    ) {
      const body = await readJson(request);
      companyRecord = {
        ...companyRecord,
        name: body.name,
        revision: companyRecord.revision + 1,
      };
      response.end(
        JSON.stringify({
          company: companyRecord,
          duplicate_suggestions: [],
          replayed: false,
        }),
      );
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });
  await new Promise((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  const apiAddress = apiServer.address();
  assert(apiAddress && typeof apiAddress !== "string");
  activeIdentity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: `admin-prune-${action}`,
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const pruneSession = new HarnessSessionState({
    instanceId: activeIdentity.instance_id,
    realmKey: `synthetic-prune-${action}`,
    mode: "standalone",
    origin: `http://127.0.0.1:${apiAddress.port}`,
    timeoutMs: 2000,
  });
  pruneSession.accept(pruneSession.ticket(), {
    token: `synthetic-prune-token-${action}`,
    identity: activeIdentity,
  });

  function PruneProbe() {
    const [selectedId, setSelectedId] = HarnessReact.useState(null);
    return h(CompanyWorkspace, {
      session: pruneSession,
      access: { recheck: async () => true },
      selectedId,
      onSelect: setSelectedId,
      blocked: false,
      presentation: "companies",
      onOpenPosition: () => {},
    });
  }

  clearScreenMemory();
  const view = mount(PruneProbe, {});
  try {
    await view.waitFor(() =>
      view.find((n) => n.props["aria-label"] === "Chọn Alpha Tech"),
    );

    // Filter with q = "Alpha".
    const searchInput = view.find(
      (n) =>
        n.type === "input" &&
        n.props["aria-label"] === "Tìm theo tên hoặc địa điểm",
    );
    assert.ok(searchInput);
    searchInput.props.onChange({ target: { value: "Alpha" } });
    await view.flush();
    view
      .find((n) => n.type === "form" && n.props["aria-label"] === "Tìm công ty")
      .props.onSubmit({ preventDefault() {} });
    await view.flush();
    await view.waitFor(
      () =>
        listQueries.at(-1) === "Alpha" &&
        view.find((n) => n.props["aria-label"] === "Chọn Alpha Tech") !== null,
    );

    // Select C1 -> SelectionBar appears.
    view
      .find((n) => n.props["aria-label"] === "Chọn Alpha Tech")
      .props.onClick();
    await view.flush();
    assert.ok(view.text().includes("Đã chọn 1"));

    // Open C1 detail and archive or rename it out of the filter.
    view
      .find((n) => n.type === "a" && n.text().trim() === "Alpha Tech")
      .props.onClick({ preventDefault() {} });
    await view.flush();
    await view.waitFor(() =>
      findButton(
        view,
        action === "archive" ? "Lưu trữ công ty" : "Sửa công ty",
      ),
    );

    if (action === "archive") {
      findButton(view, "Lưu trữ công ty").props.onClick();
      await view.flush();
      await view.waitFor(() => findButton(view, "Lưu trữ") !== null);
      findButton(view, "Lưu trữ").props.onClick();
      await view.flush();
      await view.waitFor(() => view.text().includes("Đã lưu trữ công ty."));
    } else {
      findButton(view, "Sửa công ty").props.onClick();
      await view.flush();
      await view.waitFor(() => view.find((n) => n.props.role === "dialog"));
      const dialog = view.find((n) => n.props.role === "dialog");
      const nameInput = view.find(
        (n) => n.type === "input" && n.props.value === "Alpha Tech",
      );
      assert.ok(dialog && nameInput);
      nameInput.props.onChange({ target: { value: "Beta Keep" } });
      await view.flush();
      const editForm = view.find(
        (n) =>
          n.type === "form" && n.props["aria-label"] === "Thông tin công ty",
      );
      assert.ok(editForm);
      editForm.props.onSubmit({ preventDefault() {} });
      await view.flush();
      await view.waitFor(() => view.text().includes("Đã cập nhật công ty."));
    }

    // Return to list: list is empty for q="Alpha", and SelectionBar must be gone.
    findButton(view, "Về danh sách").props.onClick();
    await view.flush();
    await view.waitFor(() =>
      view.text().includes("Không tìm thấy công ty phù hợp"),
    );
    assert.equal(view.text().includes("Đã chọn"), false, action);
    assert.equal(
      view.find((n) => n.props["aria-label"] === "Các mục đã chọn"),
      null,
      action,
    );
  } finally {
    view.unmount();
    clearScreenMemory();
    pruneSession.clear();
    apiServer.closeAllConnections();
    await new Promise((resolve) => apiServer.close(resolve));
  }
}

// (d11) 2/hanhtrinh-9: remembered invalid company search (422) never breaks Positions or Company detail, and detail does not drop list selections.
{
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const compAlpha = makeCompanyRecord({
    id: "comp-alpha",
    name: "Alpha Tech",
  });
  const compBeta = makeCompanyRecord({
    id: "comp-beta",
    name: "Beta Corp",
  });
  const companies = [compAlpha, compBeta];
  const listCalls = [];
  const detailCalls = [];
  let ownerCalls = 0;
  let activeIdentity = null;

  const apiServer = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    response.setHeader("Content-Type", "application/json");
    if (request.method === "GET" && url.pathname === "/staff/v1/access") {
      response.end(
        JSON.stringify({
          identity: activeIdentity,
          permissions: [
            "company.read",
            "company.write",
            "staff.manage",
            "position.read",
            "position.write",
          ],
        }),
      );
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === "/staff/v1/company-owners"
    ) {
      ownerCalls += 1;
      response.end(JSON.stringify({ items: [], next_after: null }));
      return;
    }
    if (request.method === "GET" && url.pathname === "/staff/v1/companies") {
      const q = url.searchParams.get("q") ?? "";
      const limit = url.searchParams.get("limit");
      const archived = url.searchParams.get("include_archived");
      listCalls.push({ q, limit, archived });
      if (q.includes("\u200B")) {
        response.statusCode = 422;
        response.end(
          JSON.stringify({
            code: "COMPANY_QUERY_INVALID",
            message: "Từ khóa tìm kiếm chứa ký tự không hợp lệ.",
            field: "q",
            action: null,
          }),
        );
        return;
      }
      const lower = q.toLowerCase();
      const matched = companies.filter(
        (item) => lower === "" || item.name.toLowerCase().includes(lower),
      );
      const items = limit ? matched.slice(0, Number(limit)) : matched;
      response.end(
        JSON.stringify({
          items,
          next_after: null,
          constraints: COMPANY_CONSTRAINTS,
        }),
      );
      return;
    }
    if (request.method === "GET") {
      const detailMatch = /^\/staff\/v1\/companies\/([^/]+)$/u.exec(
        url.pathname,
      );
      if (detailMatch) {
        const id = decodeURIComponent(detailMatch[1]);
        detailCalls.push(id);
        const found = companies.find((item) => item.id === id);
        if (found) {
          response.end(JSON.stringify(found));
          return;
        }
      }
      const posMatch = /^\/staff\/v1\/companies\/([^/]+)\/positions$/u.exec(
        url.pathname,
      );
      if (posMatch) {
        response.end(
          JSON.stringify({
            items: [],
            next_after: null,
            limit: 20,
            constraints: {
              version: "v1",
              title_characters: 200,
              jd_content_characters: 20000,
              jd_source_characters: 500,
              page_size: 20,
              max_page_size: 200,
              search_characters: 120,
            },
          }),
        );
        return;
      }
    }
    response.statusCode = 404;
    response.end("{}");
  });
  await new Promise((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  const apiAddress = apiServer.address();
  assert(apiAddress && typeof apiAddress !== "string");
  activeIdentity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "admin-hanhtrinh9",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const h9Session = new HarnessSessionState({
    instanceId: activeIdentity.instance_id,
    realmKey: "synthetic-hanhtrinh9",
    mode: "standalone",
    origin: `http://127.0.0.1:${apiAddress.port}`,
    timeoutMs: 2000,
  });
  h9Session.accept(h9Session.ticket(), {
    token: "synthetic-hanhtrinh9-token",
    identity: activeIdentity,
  });

  clearScreenMemory();
  try {
    // 1. Trigger 422 with invisible format char \u200B on #companies (remembered in screen memory).
    const listView = mount(CompanyWorkspace, {
      session: h9Session,
      access: { recheck: async () => true },
      selectedId: null,
      onSelect: () => {},
      blocked: false,
      presentation: "companies",
      onOpenPosition: () => {},
    });
    try {
      await listView.waitFor(() => listView.text().includes(compAlpha.name));
      const searchInput = listView.find(
        (n) =>
          n.type === "input" &&
          n.props["aria-label"] === "Tìm theo tên hoặc địa điểm",
      );
      assert.ok(searchInput);
      searchInput.props.onChange({ target: { value: "ABC\u200B" } });
      await listView.flush();
      listView
        .find(
          (n) => n.type === "form" && n.props["aria-label"] === "Tìm công ty",
        )
        .props.onSubmit({ preventDefault() {} });
      await listView.flush();
      await listView.waitFor(() =>
        listView.text().includes("Từ khóa tìm kiếm chứa ký tự không hợp lệ."),
      );
    } finally {
      listView.unmount();
    }

    // 2. Mount #positions/<id>: must only call GET /staff/v1/companies/<id> and render PositionWorkspace.
    listCalls.length = 0;
    detailCalls.length = 0;
    ownerCalls = 0;
    const posView = mount(CompanyWorkspace, {
      session: h9Session,
      access: { recheck: async () => true },
      selectedId: compAlpha.id,
      onSelect: () => {},
      blocked: false,
      presentation: "positions",
      onOpenPosition: () => {},
    });
    try {
      await posView.waitFor(
        () =>
          posView.find(
            (n) =>
              n.props.role === "region" &&
              n.props["aria-label"] === "Vị trí và tiêu chí đánh giá",
          ) !== null && posView.text().includes(compAlpha.name),
      );
      assert.deepEqual(detailCalls, [compAlpha.id]);
      assert.equal(listCalls.length, 0);
      assert.equal(ownerCalls, 0);
      assert.equal(
        posView.text().includes("Từ khóa tìm kiếm chứa ký tự không hợp lệ."),
        false,
      );
    } finally {
      posView.unmount();
    }

    // 3. Mount #companies/<id>: must fetch constraints with q=""&limit=1 (never \u200B) and enable actions.
    listCalls.length = 0;
    detailCalls.length = 0;
    ownerCalls = 0;
    const detailView = mount(CompanyWorkspace, {
      session: h9Session,
      access: { recheck: async () => true },
      selectedId: compAlpha.id,
      onSelect: () => {},
      blocked: false,
      presentation: "companies",
      onOpenPosition: () => {},
    });
    try {
      await detailView.waitFor(
        () => findButton(detailView, "Sửa công ty")?.props.disabled === false,
      );
      assert.deepEqual(detailCalls, [compAlpha.id]);
      assert.equal(ownerCalls, 1);
      assert.deepEqual(listCalls, [{ q: "", limit: "1", archived: "false" }]);
      assert.equal(
        findButton(detailView, "Lưu trữ công ty")?.props.disabled,
        false,
      );
      assert.equal(
        findButton(detailView, "Xóa vĩnh viễn công ty")?.props.disabled,
        false,
      );
      assert.equal(
        detailView.text().includes("Từ khóa tìm kiếm chứa ký tự không hợp lệ."),
        false,
      );
    } finally {
      detailView.unmount();
    }

    // 4. Tick a filtered company, open detail, and return to list -> selection stays intact.
    clearScreenMemory();
    function SelectionReturnProbe() {
      const [selectedId, setSelectedId] = HarnessReact.useState(null);
      return h(CompanyWorkspace, {
        session: h9Session,
        access: { recheck: async () => true },
        selectedId,
        onSelect: setSelectedId,
        blocked: false,
        presentation: "companies",
        onOpenPosition: () => {},
      });
    }
    const selectionView = mount(SelectionReturnProbe, {});
    try {
      await selectionView.waitFor(
        () =>
          selectionView.find(
            (n) => n.props["aria-label"] === "Chọn Alpha Tech",
          ) !== null,
      );
      selectionView
        .find(
          (n) =>
            n.type === "input" &&
            n.props["aria-label"] === "Tìm theo tên hoặc địa điểm",
        )
        .props.onChange({ target: { value: "Beta" } });
      await selectionView.flush();
      selectionView
        .find(
          (n) => n.type === "form" && n.props["aria-label"] === "Tìm công ty",
        )
        .props.onSubmit({ preventDefault() {} });
      await selectionView.flush();
      await selectionView.waitFor(
        () =>
          selectionView.find(
            (n) => n.props["aria-label"] === "Chọn Beta Corp",
          ) !== null &&
          selectionView.find(
            (n) => n.props["aria-label"] === "Chọn Alpha Tech",
          ) === null,
      );

      selectionView
        .find((n) => n.props["aria-label"] === "Chọn Beta Corp")
        .props.onClick();
      await selectionView.flush();
      assert.ok(selectionView.text().includes("Đã chọn 1"));

      listCalls.length = 0;
      selectionView
        .find(
          (n) => n.type === "a" && n.props["data-company-id"] === "comp-beta",
        )
        .props.onClick({ preventDefault() {} });
      await selectionView.flush();
      await selectionView.waitFor(
        () =>
          findButton(selectionView, "Sửa công ty")?.props.disabled === false,
      );
      assert.equal(listCalls.length, 0);

      findButton(selectionView, "Về danh sách").props.onClick();
      await selectionView.flush();
      await selectionView.waitFor(
        () =>
          selectionView.find(
            (n) => n.props["aria-label"] === "Chọn Beta Corp",
          ) !== null,
      );
      assert.ok(selectionView.text().includes("Đã chọn 1"));
      assert.equal(
        selectionView.find((n) => n.props["aria-label"] === "Chọn Beta Corp")
          ?.props["aria-checked"],
        true,
      );
    } finally {
      selectionView.unmount();
    }
  } finally {
    clearScreenMemory();
    h9Session.clear();
    apiServer.closeAllConnections();
    await new Promise((resolve) => apiServer.close(resolve));
  }
}

// (d12) 2/nguoi-5: focus moves to Chi tiết công ty via useGuardedRoute on open, returns to the company link (or Công ty heading when missing) on back, and never grabs focus in positions mode.
{
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );
  const { UnsavedDraftProvider, useGuardedRoute } = loadTsxModule(
    "apps/desktop/src/unsaved-guard.tsx",
  );
  const comp1 = makeCompanyRecord({ id: "comp-1", name: "Công ty Một" });
  const comp2 = makeCompanyRecord({ id: "comp-2", name: "Công ty Hai" });
  let listed = [comp1, comp2];
  let holdList = null;
  let failList = false;
  let activeIdentity = null;

  const apiServer = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    response.setHeader("Content-Type", "application/json");
    if (request.method === "GET" && url.pathname === "/staff/v1/access") {
      response.end(
        JSON.stringify({
          identity: activeIdentity,
          permissions: ["company.read", "company.write", "position.read"],
        }),
      );
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === "/staff/v1/company-owners"
    ) {
      response.end(JSON.stringify({ items: [], next_after: null }));
      return;
    }
    if (request.method === "GET" && url.pathname === "/staff/v1/companies") {
      if (holdList) {
        const pending = holdList;
        holdList = null;
        await pending;
      }
      if (failList) {
        response.statusCode = 503;
        response.end(
          JSON.stringify({
            code: "COMPANY_LIST_UNAVAILABLE",
            message: "Chưa tải được danh sách công ty.",
            field: null,
            action: null,
          }),
        );
        return;
      }
      response.end(
        JSON.stringify({
          items: listed,
          next_after: null,
          constraints: COMPANY_CONSTRAINTS,
        }),
      );
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === `/staff/v1/companies/${comp1.id}`
    ) {
      response.end(JSON.stringify(comp1));
      return;
    }
    if (
      request.method === "GET" &&
      url.pathname === `/staff/v1/companies/${comp2.id}`
    ) {
      response.end(JSON.stringify(comp2));
      return;
    }
    if (
      request.method === "GET" &&
      /^\/staff\/v1\/companies\/[^/]+\/positions$/u.test(url.pathname)
    ) {
      response.end(
        JSON.stringify({
          items: [],
          next_after: null,
          limit: 20,
          constraints: {
            version: "v1",
            title_characters: 200,
            jd_content_characters: 20000,
            jd_source_characters: 500,
            page_size: 20,
            max_page_size: 200,
            search_characters: 120,
          },
        }),
      );
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });
  await new Promise((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  const apiAddress = apiServer.address();
  assert(apiAddress && typeof apiAddress !== "string");
  activeIdentity = {
    instance_id: randomUUID(),
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "recruiter-nguoi5",
    role: "recruiter",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const focusSession = new HarnessSessionState({
    instanceId: activeIdentity.instance_id,
    realmKey: "synthetic-nguoi5",
    mode: "standalone",
    origin: `http://127.0.0.1:${apiAddress.port}`,
    timeoutMs: 2000,
  });
  focusSession.accept(focusSession.ticket(), {
    token: "synthetic-nguoi5-token",
    identity: activeIdentity,
  });

  const parseCompanyId = (hash) => {
    const clean = hash.replace(/^#/u, "");
    if (clean.startsWith("companies/")) {
      return decodeURIComponent(clean.slice("companies/".length));
    }
    return null;
  };
  const nextFrame = () =>
    new Promise((resolve) => {
      requestAnimationFrame(resolve);
    });

  function GuardedCompaniesProbe() {
    const { route: selectedId, open } = useGuardedRoute(parseCompanyId);
    return h(
      "main",
      null,
      h(CompanyWorkspace, {
        session: focusSession,
        access: { recheck: async () => true },
        selectedId,
        onSelect: (id) => {
          open(id ? `companies/${encodeURIComponent(id)}` : "companies");
        },
        blocked: false,
        presentation: "companies",
        onOpenPosition: () => {},
      }),
    );
  }

  clearScreenMemory();
  const view = mount(
    () => h(UnsavedDraftProvider, null, h(GuardedCompaniesProbe, null)),
    {},
  );
  const prevQuery = document.querySelector;
  document.querySelector = (selector) => {
    if (selector === "main h1" || selector === "h1") {
      return view.find((n) => n.type === "h1");
    }
    return null;
  };
  let releaseList = null;
  try {
    // (1) Entering detail from <a data-company-id="comp-2"> moves focus to <h1>Chi tiết công ty</h1>.
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "a" && n.props["data-company-id"] === "comp-2",
        ) !== null,
    );
    const link2 = view.find(
      (n) => n.type === "a" && n.props["data-company-id"] === "comp-2",
    );
    assert.ok(link2);
    link2.focus();
    assert.equal(document.activeElement, link2);

    link2.props.onClick({ preventDefault() {} });
    await view.flush();
    await view.waitFor(
      () =>
        findButton(view, "Về danh sách") !== null &&
        view.text().includes(comp2.name),
    );
    await nextFrame();
    assert.equal(document.activeElement?.type, "h1");
    assert.equal(document.activeElement?.text().trim(), "Chi tiết công ty");
    assert.equal(document.activeElement?.props.tabIndex, -1);
    assert.equal(document.activeElement?.isConnected, true);

    // (2) Returning to list restores focus to <a data-company-id="comp-2"> even after rAF focuses <h1> while loading.
    holdList = new Promise((resolve) => {
      releaseList = resolve;
    });
    const backBtn = findButton(view, "Về danh sách");
    assert.ok(backBtn);
    backBtn.focus();
    assert.equal(document.activeElement, backBtn);

    backBtn.props.onClick();
    await view.flush();
    await nextFrame();
    assert.equal(document.activeElement?.type, "h1");
    assert.equal(document.activeElement?.text().trim(), "Công ty");

    releaseList();
    releaseList = null;
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "a" && n.props["data-company-id"] === "comp-2",
        ) !== null,
    );
    await nextFrame();
    assert.equal(document.activeElement?.type, "a");
    assert.equal(document.activeElement?.props["data-company-id"], "comp-2");
    assert.equal(document.activeElement?.isConnected, true);

    // (3) When comp-2 is gone from the reloaded list, returning falls back to <h1>Công ty</h1>.
    const link2Again = document.activeElement;
    link2Again.props.onClick({ preventDefault() {} });
    await view.flush();
    await view.waitFor(
      () =>
        findButton(view, "Về danh sách") !== null &&
        view.text().includes(comp2.name),
    );
    await nextFrame();

    listed = [comp1];
    const backBtn2 = findButton(view, "Về danh sách");
    assert.ok(backBtn2);
    backBtn2.focus();
    backBtn2.props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "a" && n.props["data-company-id"] === "comp-1",
        ) !== null,
    );
    await nextFrame();
    assert.equal(document.activeElement?.type, "h1");
    assert.equal(document.activeElement?.text().trim(), "Công ty");
    assert.equal(document.activeElement?.isConnected, true);

    // (4a) If the user moves focus into the search input while the list is loading, returning never steals focus.
    const link1 = view.find(
      (n) => n.type === "a" && n.props["data-company-id"] === "comp-1",
    );
    assert.ok(link1);
    link1.focus();
    link1.props.onClick({ preventDefault() {} });
    await view.flush();
    await view.waitFor(
      () =>
        findButton(view, "Về danh sách") !== null &&
        view.text().includes(comp1.name),
    );
    await nextFrame();

    holdList = new Promise((resolve) => {
      releaseList = resolve;
    });
    const backBtn3 = findButton(view, "Về danh sách");
    assert.ok(backBtn3);
    backBtn3.focus();
    backBtn3.props.onClick();
    await view.flush();

    const searchInput = view.find(
      (n) =>
        n.type === "input" &&
        n.props["aria-label"] === "Tìm theo tên hoặc địa điểm",
    );
    assert.ok(searchInput);
    searchInput.focus();
    assert.equal(document.activeElement, searchInput);
    await nextFrame();
    assert.equal(document.activeElement, searchInput);

    releaseList();
    releaseList = null;
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "a" && n.props["data-company-id"] === "comp-1",
        ) !== null,
    );
    await nextFrame();
    assert.equal(document.activeElement, searchInput);
    assert.equal(document.activeElement?.isConnected, true);

    // (4b) If the reloaded list fails, returning falls back to <h1>Công ty</h1>.
    const link1Again = view.find(
      (n) => n.type === "a" && n.props["data-company-id"] === "comp-1",
    );
    assert.ok(link1Again);
    link1Again.focus();
    link1Again.props.onClick({ preventDefault() {} });
    await view.flush();
    await view.waitFor(
      () =>
        findButton(view, "Về danh sách") !== null &&
        view.text().includes(comp1.name),
    );
    await nextFrame();

    failList = true;
    const backBtn4 = findButton(view, "Về danh sách");
    assert.ok(backBtn4);
    backBtn4.focus();
    backBtn4.props.onClick();
    await view.flush();
    await view.waitFor(() =>
      view.text().includes("Chưa tải được danh sách công ty."),
    );
    await nextFrame();
    assert.equal(document.activeElement?.type, "h1");
    assert.equal(document.activeElement?.text().trim(), "Công ty");
    assert.equal(document.activeElement?.isConnected, true);
    failList = false;
  } finally {
    releaseList?.();
    document.querySelector = prevQuery;
    view.unmount();
  }

  // (4) presentation="positions" never grabs focus onto <h2> company name.
  const posView = mount(CompanyWorkspace, {
    session: focusSession,
    access: { recheck: async () => true },
    selectedId: comp1.id,
    onSelect: () => {},
    blocked: false,
    presentation: "positions",
    onOpenPosition: () => {},
  });
  try {
    await posView.waitFor(
      () =>
        posView.find(
          (n) => n.type === "h2" && n.text().includes(comp1.name),
        ) !== null,
    );
    await nextFrame();
    assert.notEqual(document.activeElement?.type, "h2");
  } finally {
    posView.unmount();
    clearScreenMemory();
    focusSession.clear();
    apiServer.closeAllConnections();
    await new Promise((resolve) => apiServer.close(resolve));
  }
}

console.log(
  "COMPANY_SCOPE_REALM_CANCEL_AND_HTTP_LOGOUT: PASS (unit supplement, not DB/native proof)",
);
