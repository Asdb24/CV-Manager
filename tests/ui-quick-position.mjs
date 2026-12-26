import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

// Node test-only TypeScript/TSX/CSS hook so we import and SSR-render the real
// application modules (`quick-create-flow.ts`, `quick-create.tsx`, `workspace.tsx`)
// instead of grepping source files.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (
        error?.code === "ERR_MODULE_NOT_FOUND" &&
        specifier.startsWith(".") &&
        !/\.[cm]?[jt]sx?$/u.test(specifier)
      ) {
        for (const suffix of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
          try {
            return next(specifier + suffix, context);
          } catch (candidateError) {
            if (candidateError?.code !== "ERR_MODULE_NOT_FOUND") {
              throw candidateError;
            }
          }
        }
      }
      throw error;
    }
  },
  load(url, context, next) {
    if (url.endsWith(".css")) {
      return {
        format: "module",
        shortCircuit: true,
        source: "export default {};",
      };
    }
    if (url.includes("/@radix-ui/react-portal/dist/index.")) {
      return {
        format: "module",
        shortCircuit: true,
        source:
          'import * as React from "react"; export const Portal = React.forwardRef(function Portal({ children }, _ref) { return React.createElement(React.Fragment, null, children); }); export const Root = Portal;',
      };
    }
    if (
      url.includes("/react-remove-scroll/dist/") &&
      url.endsWith("/index.js")
    ) {
      return {
        format: "module",
        shortCircuit: true,
        source:
          "export function RemoveScroll({ children }) { return children; } export default RemoveScroll;",
      };
    }
    if (
      (url.endsWith(".ts") || url.endsWith(".tsx")) &&
      (!url.includes("/node_modules/") || url.includes("/node_modules/@cv/"))
    ) {
      return {
        format: "module",
        shortCircuit: true,
        source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
          compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.ESNext,
            jsx: ts.JsxEmit.ReactJSX,
          },
        }).outputText,
      };
    }
    return next(url, context);
  },
});

const { runQuickCreateFlow } =
  await import("../apps/desktop/src/positions/quick-create-flow.ts");

const {
  QUICK_POSITION_HANDOFF_TTL_MS,
  canCreateCompanyInQuickPosition,
  canOpenQuickPosition,
  clearQuickPositionHandoff,
  consumeQuickPositionHandoff,
  isQuickCreateStaleFailure,
  QuickCreateApiError,
  QuickCreateStaleError,
  readQuickCreateErrorMessage,
  saveQuickPositionHandoff,
} = await import("../apps/desktop/src/positions/quick-create-handoff.ts");

const {
  DEFAULT_RUBRIC_TEXT_CHARACTERS,
  QUICK_CREATE_JD_ERROR,
  QUICK_CREATE_POSITION_ERROR,
  QUICK_CREATE_SOURCE_ERROR,
  QUICK_CREATE_SOURCE_INCOMPLETE_TITLE,
  createQuickCreateCheckpoint,
  prepareStepIdempotencyKey,
  validateQuickCreateInput,
} = await import("../apps/desktop/src/positions/quick-create-validation.ts");

const { quickCreateOutcomeToCreated } =
  await import("../apps/desktop/src/positions/quick-create-focus.ts");

const { companyListAnnouncement } =
  await import("../apps/desktop/src/positions/quick-create-types.ts");

const {
  DEFAULT_JD_SOURCE,
  QUICK_CREATE_JD_USAGE_RIGHT,
  C5_JD_USAGE_RIGHT,
  sourceDraftFromJd,
} = await import("../apps/desktop/src/positions/jd-source.ts");

const { QuickPositionDialog } =
  await import("../apps/desktop/src/positions/quick-create.tsx");

const { QuickPositionFormContent } =
  await import("../apps/desktop/src/positions/quick-create-form.tsx");

const {
  PositionDeferredQuickNotice,
  PositionQuickProgressNotice,
  statusNoticeKind,
} = await import("../apps/desktop/src/positions/workspace-notices.tsx");

// Minimal browser/build-time global shims required only because workspace.tsx
// transitively imports screening/store.ts (top-level window listener) and
// screening/entry.tsx (Vite-defined __CLIENT_CONFIGURATION__).
if (typeof globalThis.window === "undefined") {
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    location: { hash: "" },
  };
}
if (typeof globalThis.__CLIENT_CONFIGURATION__ === "undefined") {
  globalThis.__CLIENT_CONFIGURATION__ = {
    api_origin: "http://127.0.0.1:1",
    desktop_origin: "http://127.0.0.1:1",
    web_origin: "http://127.0.0.1:1",
    request_timeout_ms: 1000,
    profile: "test",
    instance_id: "00000000-0000-4000-8000-000000000001",
  };
}

const {
  PositionWorkspace,
  keepQuickPositionProgress,
  keepQuickPositionFailure,
  keptQuickPositionProgress,
  pendingQuickPositionRun,
  quickPositionFailure,
  trackQuickPositionRun,
} = await import("../apps/desktop/src/positions/workspace.tsx");
const {
  OVERVIEW_QUICK_CREATE_SCOPE,
  createdQuickPositionMessage,
  keepPendingSourceRetry,
  pendingSourceRetry,
} = await import("../apps/desktop/src/positions/workspace-store.ts");
const { CompanyRequestError, staffAuthorityKey } =
  await import("@cv/api-client/company");

const { UIProvider } = await import("@cv/ui");
const { MemorySessionState } = await import("@cv/api-client/session");

function makeKeyGenerator(prefix = "key") {
  let count = 0;
  return () => {
    count += 1;
    return `${prefix}-${count}`;
  };
}

function baseInput(overrides = {}) {
  return {
    companyMode: "existing",
    existingCompanyId: "comp-1",
    existingCompanyName: "Công ty Mẫu Alpha",
    newCompanyName: "",
    newCompanyLocation: "",
    title: "Kỹ sư Backend",
    jdContent: "Yêu cầu 3 năm kinh nghiệm Python và PostgreSQL.",
    jdSource: "Nội bộ tuyển dụng",
    jdUsageRight: QUICK_CREATE_JD_USAGE_RIGHT,
    referenceDate: "2026-12-13",
    ...overrides,
  };
}

function sampleCompany(id, name) {
  return {
    id,
    name,
    office_location: "Hà Nội",
    archived_at: null,
    revision: 1,
    created_at: "2026-12-10T00:00:00Z",
    updated_at: "2026-12-10T00:00:00Z",
    owner_user_id: "user-1",
  };
}

function baseFormProps(overrides = {}) {
  const { companyChanging = false, ...rest } = overrides;
  const props = {
    canCreateCompany: true,
    companies: [
      sampleCompany("comp-1", "Công ty Mẫu Alpha"),
      sampleCompany("comp-2", "Công ty Mẫu Beta"),
    ],
    companiesLoading: false,
    companiesError: null,
    companySearch: "",
    companiesNextAfter: null,
    loadingMoreCompanies: false,
    loadMoreError: null,
    defaultCompanyId: "comp-1",
    defaultCompany: null,
    companyMode: "existing",
    existingCompanyId: "comp-1",
    newCompanyName: "",
    newCompanyLocation: "",
    title: "Kỹ sư Backend",
    jdContent: "Yêu cầu Python và PostgreSQL.",
    jdSource: "",
    jdUsageRight: QUICK_CREATE_JD_USAGE_RIGHT,
    referenceDate: "",
    checkpoint: createQuickCreateCheckpoint(makeKeyGenerator("ssr")),
    pending: false,
    error: null,
    advancedOpen: false,
    closeConfirmVisible: false,
    savedCompanyUnavailable: false,
    ...rest,
  };
  const companyLocked = Boolean(props.checkpoint.companyId);
  const companyListStale = props.companyListStale ?? props.companiesLoading;
  const compactCompanyMode =
    props.compactCompanyMode ??
    (!companyLocked &&
      props.companyMode === "existing" &&
      props.defaultCompany !== null &&
      props.defaultCompany.name.trim() !== "" &&
      props.existingCompanyId === props.defaultCompany.id &&
      !companyChanging);
  const searchHasNoMatches =
    props.searchHasNoMatches ??
    (!compactCompanyMode &&
      !companyLocked &&
      props.companyMode === "existing" &&
      !companyListStale &&
      !props.companiesError &&
      props.companySearch.trim() !== "" &&
      props.companies.length === 0);
  const selectedCompanyName =
    props.selectedCompanyName ??
    props.companies.find((company) => company.id === props.existingCompanyId)
      ?.name ??
    (props.defaultCompany && props.existingCompanyId === props.defaultCompany.id
      ? props.defaultCompany.name
      : "");
  const statusAnnouncement =
    props.statusAnnouncement ??
    (props.pending
      ? "Đang lưu thông tin vị trí..."
      : companyLocked || compactCompanyMode
        ? ""
        : companyListAnnouncement({
            mode: props.companyMode,
            loading: props.companiesLoading,
            loadingMore: props.loadingMoreCompanies,
            error: props.companiesError,
            savedCompanyGone: props.savedCompanyUnavailable,
            listOpen: Boolean(props.companyListOpen),
            search: props.companySearch,
            count: props.companies.length,
            nextAfter: props.companiesNextAfter,
          }));
  return {
    ...props,
    compactCompanyMode,
    companyListStale,
    searchHasNoMatches,
    selectedCompanyName,
    statusAnnouncement,
  };
}

function renderWithUi(element) {
  return renderToStaticMarkup(React.createElement(UIProvider, null, element));
}

function extractElementsByTag(html, tagName) {
  const regex = new RegExp(`<${tagName}\\b([^>]*)>`, "gu");
  return [...html.matchAll(regex)].map((match) => {
    const attrs = {};
    for (const attr of match[1].matchAll(/([\w:-]+)(?:="([^"]*)")?/gu)) {
      attrs[attr[1]] = attr[2] ?? "";
    }
    return { raw: match[0], attrs };
  });
}

function countRole(html, role) {
  return [...html.matchAll(new RegExp(`role="${role}"`, "gu"))].length;
}

function makeSessionAndAccess(permissions, role = "recruiter") {
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "synthetic-recruiter",
    role,
    expires_at: "2099-01-01T00:00:00Z",
  };
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-quick-position-ssr",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), {
    token: "synthetic-ssr-token",
    identity,
  });
  const access = {
    identity,
    permissions,
    staff_access_version: 1,
  };
  return { session, access };
}

// ---------------------------------------------------------------------------
// 1. 4-step quick-create-flow.ts behavioral tests
// ---------------------------------------------------------------------------

test("createQuickCreateCheckpoint allocates exactly 4 isolated per-step keys (company, position, jd, source; no rubric)", () => {
  const checkpoint = createQuickCreateCheckpoint();
  assert.deepEqual(Object.keys(checkpoint.keys).sort(), [
    "company",
    "jd",
    "position",
    "source",
  ]);
  const keys = [
    checkpoint.keys.company,
    checkpoint.keys.position,
    checkpoint.keys.jd,
    checkpoint.keys.source,
  ];
  for (const key of keys) {
    assert.equal(typeof key, "string");
    assert.ok(key.trim().length > 0, "idempotency key must be non-empty");
  }
  assert.equal(
    new Set(keys).size,
    4,
    "company, position, jd, and source steps must have distinct keys",
  );
  assert.equal(checkpoint.companyId, null);
  assert.equal(checkpoint.companyName, null);
  assert.equal(checkpoint.positionId, null);
  assert.equal(checkpoint.positionRevision, null);
  assert.equal(checkpoint.jdId, null);
  assert.equal(checkpoint.jdVersion, null);
  assert.equal(checkpoint.jdSource, null);
  assert.equal(checkpoint.jdSaved, false);
  assert.equal(checkpoint.sourceId, null);
  assert.equal(checkpoint.sourceSaved, false);
  assert.deepEqual(checkpoint.submittedFingerprints, {});
  assert.equal("rubric" in checkpoint.keys, false);
  assert.equal("rubricSaved" in checkpoint, false);
});

test("happy path: existing company + JD approves JD and writes approved source in one flow (no rubric or nextTab)", async () => {
  const checkpoint = createQuickCreateCheckpoint(makeKeyGenerator("existing"));
  const calls = [];
  const transport = {
    async createCompany(body, key) {
      calls.push({ op: "createCompany", body, key });
      return { id: "unexpected", name: body.name };
    },
    async createPosition(companyId, body, key) {
      calls.push({ op: "createPosition", companyId, body, key });
      return { id: "pos-101", revision: 1 };
    },
    async createJd(companyId, positionId, body, key) {
      calls.push({ op: "createJd", companyId, positionId, body, key });
      return {
        jd: { id: "jd-1", version: 1, source: body.source },
        position: { revision: 2 },
      };
    },
    async createSource(companyId, positionId, body, key) {
      calls.push({ op: "createSource", companyId, positionId, body, key });
      return { source: { id: "src-1" }, position_revision: 3 };
    },
  };

  const outcome = await runQuickCreateFlow(
    baseInput({
      existingCompanyId: "  comp-1  ",
      existingCompanyName: "  Công ty Mẫu Alpha  ",
      title: "  Kỹ sư Backend  ",
      jdContent: "  Yêu cầu Python và PostgreSQL.  ",
      jdSource: "  Nhân viên nhập  ",
      jdUsageRight: `  ${QUICK_CREATE_JD_USAGE_RIGHT}  `,
      referenceDate: "2026-12-13",
    }),
    checkpoint,
    transport,
    ["position.read", "position.write"],
  );

  assert.equal(outcome.ok, true);
  assert.equal(outcome.companyId, "comp-1");
  assert.equal(outcome.companyName, "Công ty Mẫu Alpha");
  assert.equal(outcome.positionId, "pos-101");
  assert.equal(outcome.jdId, "jd-1");
  assert.equal(outcome.sourceId, "src-1");
  assert.equal(outcome.hasJd, true);
  assert.equal(outcome.sourceSaved, true);
  assert.equal("nextTab" in outcome, false);
  assert.equal("rubricId" in outcome, false);
  assert.equal(outcome.checkpoint.companyId, "comp-1");
  assert.equal(outcome.checkpoint.positionId, "pos-101");
  assert.equal(outcome.checkpoint.positionRevision, 3);
  assert.equal(outcome.checkpoint.jdSaved, true);
  assert.equal(outcome.checkpoint.sourceSaved, true);

  assert.deepEqual(calls, [
    {
      op: "createPosition",
      companyId: "comp-1",
      body: { title: "Kỹ sư Backend" },
      key: "existing-2",
    },
    {
      op: "createJd",
      companyId: "comp-1",
      positionId: "pos-101",
      body: {
        expected_revision: 1,
        previous_jd_id: null,
        content: "Yêu cầu Python và PostgreSQL.",
        source: "Nhân viên nhập",
        reference_date: "2026-12-13",
        status: "approved",
      },
      key: "existing-3",
    },
    {
      op: "createSource",
      companyId: "comp-1",
      positionId: "pos-101",
      body: {
        expected_revision: 2,
        previous_id: null,
        title: "JD bản 1",
        content:
          "Yêu cầu tuyển dụng trong mô tả công việc (JD) bản 1 đã duyệt của vị trí này. Toàn văn xem ở thẻ Mô tả.",
        provenance: "Nhân viên nhập",
        license: QUICK_CREATE_JD_USAGE_RIGHT,
        status: "approved",
      },
      key: "existing-4",
    },
  ]);
});

test("happy path: new company + blank JD calls createCompany & createPosition and skips createJd and createSource", async () => {
  const checkpoint = createQuickCreateCheckpoint(makeKeyGenerator("newco"));
  const calls = [];
  const transport = {
    async createCompany(body, key) {
      calls.push({ op: "createCompany", body, key });
      return { id: "comp-new-1", name: body.name };
    },
    async createPosition(companyId, body, key) {
      calls.push({ op: "createPosition", companyId, body, key });
      return { id: "pos-202", revision: 1 };
    },
    async createJd(companyId, positionId, body, key) {
      calls.push({ op: "createJd", companyId, positionId, body, key });
      return {};
    },
    async createSource(companyId, positionId, body, key) {
      calls.push({ op: "createSource", companyId, positionId, body, key });
      return {};
    },
  };

  const outcome = await runQuickCreateFlow(
    baseInput({
      companyMode: "new",
      existingCompanyId: "",
      newCompanyName: "  Công ty Mẫu Phương Bắc  ",
      newCompanyLocation: "  Hà Nội  ",
      title: "Chuyên viên phân tích dữ liệu",
      jdContent: "   ",
      jdSource: "",
      jdUsageRight: "",
      referenceDate: "",
    }),
    checkpoint,
    transport,
    ["position.write", "company.write"],
  );

  assert.equal(outcome.ok, true);
  assert.equal(outcome.companyId, "comp-new-1");
  assert.equal(outcome.companyName, "Công ty Mẫu Phương Bắc");
  assert.equal(outcome.positionId, "pos-202");
  assert.equal(outcome.jdId, null);
  assert.equal(outcome.sourceId, null);
  assert.equal(outcome.hasJd, false);
  assert.equal(outcome.sourceSaved, false);
  assert.equal(outcome.checkpoint.companyName, "Công ty Mẫu Phương Bắc");

  assert.deepEqual(calls, [
    {
      op: "createCompany",
      body: {
        name: "Công ty Mẫu Phương Bắc",
        office_location: "Hà Nội",
      },
      key: "newco-1",
    },
    {
      op: "createPosition",
      companyId: "comp-new-1",
      body: { title: "Chuyên viên phân tích dữ liệu" },
      key: "newco-2",
    },
  ]);
});

test("happy path: new company + position + approved JD + approved source executes all 4 steps with distinct keys", async () => {
  const checkpoint = createQuickCreateCheckpoint(makeKeyGenerator("full4"));
  const calls = [];
  const transport = {
    async createCompany(body, key) {
      calls.push({ op: "createCompany", body, key });
      return { id: "comp-full", name: body.name };
    },
    async createPosition(companyId, body, key) {
      calls.push({ op: "createPosition", companyId, body, key });
      return { id: "pos-full", revision: 1 };
    },
    async createJd(companyId, positionId, body, key) {
      calls.push({ op: "createJd", companyId, positionId, body, key });
      return { jdId: "jd-full-1", positionRevision: 2 };
    },
    async createSource(companyId, positionId, body, key) {
      calls.push({ op: "createSource", companyId, positionId, body, key });
      return { sourceId: "src-full-1", positionRevision: 3 };
    },
  };

  const outcome = await runQuickCreateFlow(
    baseInput({
      companyMode: "new",
      existingCompanyId: "",
      newCompanyName: "Công ty Toàn Trình",
      newCompanyLocation: "",
      title: "Kỹ sư hệ thống phân tán",
      jdContent: "Thiết kế dịch vụ chịu tải cao.",
      jdSource: "",
      jdUsageRight: "Dùng nội bộ theo hợp đồng tuyển dụng.",
      referenceDate: "",
    }),
    checkpoint,
    transport,
    new Set(["position.write", "company.write"]),
  );

  assert.equal(outcome.ok, true);
  assert.equal(outcome.companyId, "comp-full");
  assert.equal(outcome.companyName, "Công ty Toàn Trình");
  assert.equal(outcome.positionId, "pos-full");
  assert.equal(outcome.jdId, "jd-full-1");
  assert.equal(outcome.sourceId, "src-full-1");
  assert.equal(outcome.hasJd, true);
  assert.equal(outcome.sourceSaved, true);
  assert.equal(outcome.checkpoint.positionRevision, 3);
  assert.equal(outcome.checkpoint.jdSaved, true);
  assert.equal(outcome.checkpoint.sourceSaved, true);

  assert.deepEqual(
    calls.map((c) => [c.op, c.key]),
    [
      ["createCompany", "full4-1"],
      ["createPosition", "full4-2"],
      ["createJd", "full4-3"],
      ["createSource", "full4-4"],
    ],
  );
  assert.equal(calls[0].body.office_location, null);
  assert.equal(calls[2].body.source, DEFAULT_JD_SOURCE);
  assert.equal(calls[2].body.previous_jd_id, null);
  assert.equal(calls[2].body.reference_date, null);
  assert.equal(calls[2].body.expected_revision, 1);
  assert.equal(calls[2].body.status, "approved");
  assert.deepEqual(calls[3].body, {
    expected_revision: 2,
    previous_id: null,
    ...sourceDraftFromJd(
      { version: 1, source: DEFAULT_JD_SOURCE },
      "Dùng nội bộ theo hợp đồng tuyển dụng.",
    ),
    status: "approved",
  });
});

test("partial failure retry with unchanged inputs skips completed steps and reuses IDENTICAL idempotency key (steps 2, 3, and 4)", async () => {
  // Step 2 failure -> retry reuses keys.position and skips createCompany
  const posInitial = createQuickCreateCheckpoint(makeKeyGenerator("retry-pos"));
  const posCounts = { company: 0, position: 0, jd: 0, source: 0 };
  const positionKeys = [];
  let failPosOnce = true;

  const posTransport = {
    async createCompany(body) {
      posCounts.company += 1;
      return { id: "comp-12", name: body.name };
    },
    async createPosition(companyId, body, key) {
      posCounts.position += 1;
      positionKeys.push({ companyId, title: body.title, key });
      if (failPosOnce) {
        failPosOnce = false;
        throw new Error("Tạm mất kết nối khi tạo vị trí.");
      }
      return { id: "pos-12", revision: 1 };
    },
    async createJd() {
      posCounts.jd += 1;
      return {};
    },
    async createSource() {
      posCounts.source += 1;
      return {};
    },
  };

  const posInput = baseInput({
    companyMode: "new",
    existingCompanyId: "",
    newCompanyName: "Công ty Khôi Phục Vị Trí",
    newCompanyLocation: "",
    title: "Kỹ sư hệ thống",
    jdContent: "",
    jdSource: "",
    referenceDate: "",
  });

  const posFirst = await runQuickCreateFlow(
    posInput,
    posInitial,
    posTransport,
    ["position.write", "company.write"],
  );
  assert.equal(posFirst.ok, false);
  assert.equal(posFirst.step, "position");
  assert.equal(posFirst.checkpoint.companyId, "comp-12");
  assert.equal(posFirst.checkpoint.positionId, null);
  assert.equal(
    posInitial.companyId,
    null,
    "input checkpoint must remain immutable",
  );
  assert.deepEqual(posCounts, { company: 1, position: 1, jd: 0, source: 0 });

  const posRetried = await runQuickCreateFlow(
    posInput,
    posFirst.checkpoint,
    posTransport,
    ["position.write", "company.write"],
  );
  assert.equal(posRetried.ok, true);
  assert.deepEqual(posCounts, { company: 1, position: 2, jd: 0, source: 0 });
  assert.equal(positionKeys[0].key, "retry-pos-2");
  assert.equal(positionKeys[1].key, positionKeys[0].key);

  // Step 3 failure -> retry reuses keys.jd and skips createCompany + createPosition
  const jdInitial = createQuickCreateCheckpoint(makeKeyGenerator("retry-jd"));
  const jdCounts = { company: 0, position: 0, jd: 0, source: 0 };
  const jdCalls = [];
  let failJdOnce = true;

  const jdTransport = {
    async createCompany(body) {
      jdCounts.company += 1;
      return { id: "comp-9", name: body.name };
    },
    async createPosition() {
      jdCounts.position += 1;
      return { id: "pos-9", revision: 3 };
    },
    async createJd(companyId, positionId, body, key) {
      jdCounts.jd += 1;
      jdCalls.push({
        companyId,
        positionId,
        expected: body.expected_revision,
        key,
      });
      if (failJdOnce) {
        failJdOnce = false;
        throw { record: { message: "Máy chủ tạm thời quá tải." } };
      }
      return { jd: { id: "jd-9", version: 1 }, position: { revision: 4 } };
    },
    async createSource() {
      jdCounts.source += 1;
      return { source: { id: "src-9" }, position_revision: 5 };
    },
  };

  const jdInput = baseInput({
    companyMode: "new",
    existingCompanyId: "",
    newCompanyName: "Công ty Khôi Phục JD",
    newCompanyLocation: "",
    title: "Kỹ sư QA tự động",
    jdContent: "Kinh nghiệm Playwright và kiểm thử API.",
    jdSource: "",
    referenceDate: "",
  });

  const jdFirst = await runQuickCreateFlow(jdInput, jdInitial, jdTransport, [
    "position.write",
    "company.write",
  ]);
  assert.equal(jdFirst.ok, false);
  assert.equal(jdFirst.step, "jd");
  assert.equal(jdFirst.message, "Máy chủ tạm thời quá tải.");
  assert.equal(jdFirst.checkpoint.companyId, "comp-9");
  assert.equal(jdFirst.checkpoint.positionId, "pos-9");
  assert.equal(jdFirst.checkpoint.positionRevision, 3);
  assert.equal(jdFirst.checkpoint.jdSaved, false);

  const jdRetried = await runQuickCreateFlow(
    jdInput,
    jdFirst.checkpoint,
    jdTransport,
    ["position.write", "company.write"],
  );
  assert.equal(jdRetried.ok, true);
  assert.equal(jdRetried.jdId, "jd-9");
  assert.equal(jdRetried.sourceId, "src-9");
  assert.deepEqual(jdCounts, { company: 1, position: 1, jd: 2, source: 1 });
  assert.equal(jdCalls[0].key, "retry-jd-3");
  assert.equal(jdCalls[1].key, jdCalls[0].key);
  assert.equal(jdCalls[1].expected, 3);

  // Step 4 failure -> retry skips company/position/jd and reuses keys.source
  const srcInitial = createQuickCreateCheckpoint(makeKeyGenerator("retry-src"));
  const srcCounts = { company: 0, position: 0, jd: 0, source: 0 };
  const srcCalls = [];
  let failSrcOnce = true;
  const srcTransport = {
    async createCompany(body) {
      srcCounts.company += 1;
      return { id: "comp-s4", name: body.name };
    },
    async createPosition() {
      srcCounts.position += 1;
      return { id: "pos-s4", revision: 1 };
    },
    async createJd(_c, _p, body) {
      srcCounts.jd += 1;
      return {
        jd: { id: "jd-s4", version: 1, source: body.source },
        position: { revision: 2 },
      };
    },
    async createSource(_c, _p, body, key) {
      srcCounts.source += 1;
      srcCalls.push({ body, key });
      if (failSrcOnce) {
        failSrcOnce = false;
        throw new QuickCreateApiError("Máy chủ bận khi ghi nguồn.");
      }
      return { source: { id: "src-s4" }, position_revision: 3 };
    },
  };
  const srcInput = baseInput({
    title: "Kỹ sư Bước 4",
    jdContent: "Kinh nghiệm Python.",
    jdSource: "Email khách hàng",
  });
  const srcFirst = await runQuickCreateFlow(
    srcInput,
    srcInitial,
    srcTransport,
    ["position.write"],
  );
  assert.equal(srcFirst.ok, false);
  assert.equal(srcFirst.step, "source");
  assert.equal(srcFirst.message, "Máy chủ bận khi ghi nguồn.");
  assert.equal(srcFirst.checkpoint.positionId, "pos-s4");
  assert.equal(srcFirst.checkpoint.jdSaved, true);
  assert.equal(srcFirst.checkpoint.sourceSaved, false);
  assert.equal(srcFirst.checkpoint.positionRevision, 2);

  const srcRetried = await runQuickCreateFlow(
    srcInput,
    srcFirst.checkpoint,
    srcTransport,
    ["position.write"],
  );
  assert.equal(srcRetried.ok, true);
  assert.equal(srcRetried.sourceId, "src-s4");
  assert.equal(srcRetried.sourceSaved, true);
  assert.deepEqual(srcCounts, { company: 0, position: 1, jd: 1, source: 2 });
  assert.equal(srcCalls[0].key, "retry-src-4");
  assert.equal(srcCalls[1].key, srcCalls[0].key);
  assert.equal(srcCalls[1].body.expected_revision, 2);
});

test("Finding #7: payload-change key rotation rotates ONLY the modified failed step key while skipping earlier steps", async () => {
  // Direct prepareStepIdempotencyKey behavior (canonical key ordering + isolated rotation)
  const baseCp = createQuickCreateCheckpoint(makeKeyGenerator("prep"));
  const rotateGen = makeKeyGenerator("rotated");

  const firstPrep = prepareStepIdempotencyKey(
    baseCp,
    "jd",
    { content: "A", status: "approved" },
    rotateGen,
  );
  assert.equal(firstPrep.rotated, false);
  assert.equal(firstPrep.key, "prep-3");

  const identicalReordered = prepareStepIdempotencyKey(
    firstPrep.checkpoint,
    "jd",
    { status: "approved", content: "A" },
    rotateGen,
  );
  assert.equal(identicalReordered.rotated, false);
  assert.equal(identicalReordered.key, "prep-3");

  const modifiedPrep = prepareStepIdempotencyKey(
    identicalReordered.checkpoint,
    "jd",
    { status: "approved", content: "B" },
    rotateGen,
  );
  assert.equal(modifiedPrep.rotated, true);
  assert.equal(modifiedPrep.key, "rotated-1");
  assert.equal(modifiedPrep.checkpoint.keys.company, "prep-1");
  assert.equal(modifiedPrep.checkpoint.keys.position, "prep-2");
  assert.equal(modifiedPrep.checkpoint.keys.jd, "rotated-1");

  // Full flow: step 3 fails -> user edits JD content -> ONLY step 3 gets fresh key; steps 1 & 2 stay skipped
  const flowCp = createQuickCreateCheckpoint(makeKeyGenerator("flow"));
  const freshGen = makeKeyGenerator("fresh");
  const counts = { company: 0, position: 0, jd: 0 };
  const jdAttempts = [];
  let failOnce = true;

  const transport = {
    async createCompany(body) {
      counts.company += 1;
      return { id: "comp-rot", name: body.name };
    },
    async createPosition() {
      counts.position += 1;
      return { id: "pos-rot", revision: 1 };
    },
    async createJd(_c, _p, body, key) {
      counts.jd += 1;
      jdAttempts.push({ content: body.content, key });
      if (failOnce) {
        failOnce = false;
        throw new Error("Nội dung JD cần chỉnh sửa.");
      }
      return { jd: { id: "jd-rot" }, position: { revision: 2 } };
    },
    async createSource() {
      return { source: { id: "src-rot" }, position_revision: 3 };
    },
  };

  const originalInput = baseInput({
    companyMode: "new",
    existingCompanyId: "",
    newCompanyName: "Công ty Xoay Khóa",
    title: "Kỹ sư Bảo mật",
    jdContent: "Bản JD đầu tiên bị lỗi.",
  });

  const failed = await runQuickCreateFlow(
    originalInput,
    flowCp,
    transport,
    ["position.write", "company.write"],
    undefined,
    freshGen,
  );
  assert.equal(failed.ok, false);
  assert.equal(failed.step, "jd");
  assert.deepEqual(counts, { company: 1, position: 1, jd: 1 });
  assert.equal(jdAttempts[0].key, "flow-3");

  const editedInput = {
    ...originalInput,
    jdContent: "Bản JD đã sửa sau khi lỗi để tránh 409.",
  };
  const recovered = await runQuickCreateFlow(
    editedInput,
    failed.checkpoint,
    transport,
    ["position.write", "company.write"],
    undefined,
    freshGen,
  );
  assert.equal(recovered.ok, true);
  assert.deepEqual(
    counts,
    { company: 1, position: 1, jd: 2 },
    "earlier succeeded steps must remain skipped when failed step input changes",
  );
  assert.equal(jdAttempts[1].key, "fresh-1");
  assert.notEqual(jdAttempts[1].key, jdAttempts[0].key);
  assert.equal(recovered.checkpoint.keys.company, "flow-1");
  assert.equal(recovered.checkpoint.keys.position, "flow-2");
  assert.equal(recovered.checkpoint.keys.jd, "fresh-1");

  // Step 2 failure -> user edits position title -> ONLY step 2 rotates key while step 1 stays skipped
  const posCp = createQuickCreateCheckpoint(makeKeyGenerator("posrot"));
  const posFreshGen = makeKeyGenerator("posfresh");
  const posCounts = { company: 0, position: 0 };
  const posKeys = [];
  let failPos = true;

  const posOnlyTransport = {
    async createCompany(body) {
      posCounts.company += 1;
      return { id: "comp-p2", name: body.name };
    },
    async createPosition(_c, body, key) {
      posCounts.position += 1;
      posKeys.push({ title: body.title, key });
      if (failPos) {
        failPos = false;
        throw new Error("Tên vị trí không hợp lệ.");
      }
      return { id: "pos-p2", revision: 1 };
    },
    async createJd() {
      return {};
    },
    async createSource() {
      return {};
    },
  };

  const posInput = baseInput({
    companyMode: "new",
    existingCompanyId: "",
    newCompanyName: "Công ty Sửa Vị Trí",
    title: "Tên ban đầu",
    jdContent: "",
  });

  const posFail = await runQuickCreateFlow(
    posInput,
    posCp,
    posOnlyTransport,
    ["position.write", "company.write"],
    undefined,
    posFreshGen,
  );
  assert.equal(posFail.ok, false);
  assert.equal(posFail.step, "position");

  const posFixed = await runQuickCreateFlow(
    { ...posInput, title: "Tên đã sửa" },
    posFail.checkpoint,
    posOnlyTransport,
    ["position.write", "company.write"],
    undefined,
    posFreshGen,
  );
  assert.equal(posFixed.ok, true);
  assert.deepEqual(posCounts, { company: 1, position: 2 });
  assert.equal(posKeys[0].key, "posrot-2");
  assert.equal(posKeys[1].key, "posfresh-1");
  assert.equal(posFixed.checkpoint.keys.company, "posrot-1");
  assert.equal(posFixed.checkpoint.keys.jd, "posrot-3");
  assert.equal(posFixed.checkpoint.keys.source, "posrot-4");

  // Step 4 failure -> user edits jdUsageRight -> ONLY step 4 rotates key while steps 1-3 stay skipped
  const srcCp = createQuickCreateCheckpoint(makeKeyGenerator("srcrot"));
  const srcFreshGen = makeKeyGenerator("srcfresh");
  const srcCounts = { position: 0, jd: 0, source: 0 };
  const srcKeys = [];
  let failSrc = true;
  const srcRotTransport = {
    async createCompany() {
      throw new Error("unexpected");
    },
    async createPosition() {
      srcCounts.position += 1;
      return { id: "pos-srot", revision: 1 };
    },
    async createJd() {
      srcCounts.jd += 1;
      return { jd: { id: "jd-srot", version: 1 }, position: { revision: 2 } };
    },
    async createSource(_c, _p, body, key) {
      srcCounts.source += 1;
      srcKeys.push({ license: body.license, key });
      if (failSrc) {
        failSrc = false;
        throw new QuickCreateApiError("Quyền sử dụng cần chỉnh sửa.");
      }
      return { source: { id: "src-srot" }, position_revision: 3 };
    },
  };
  const srcInput = baseInput({ jdUsageRight: "Bản đầu" });
  const srcFail = await runQuickCreateFlow(
    srcInput,
    srcCp,
    srcRotTransport,
    ["position.write"],
    undefined,
    srcFreshGen,
  );
  assert.equal(srcFail.ok, false);
  assert.equal(srcFail.step, "source");
  const srcFixed = await runQuickCreateFlow(
    { ...srcInput, jdUsageRight: "Bản đã sửa" },
    srcFail.checkpoint,
    srcRotTransport,
    ["position.write"],
    undefined,
    srcFreshGen,
  );
  assert.equal(srcFixed.ok, true);
  assert.deepEqual(srcCounts, { position: 1, jd: 1, source: 2 });
  assert.equal(srcKeys[0].key, "srcrot-4");
  assert.equal(srcKeys[1].key, "srcfresh-1");
  assert.equal(srcFixed.checkpoint.keys.jd, "srcrot-3");
  assert.equal(srcFixed.checkpoint.keys.source, "srcfresh-1");
});

test("Finding #10: constraints validation rejects over-length company/title/JD/source BEFORE step 1 (zero transport calls)", async () => {
  let invoked = 0;
  const transport = {
    async createCompany() {
      invoked += 1;
      return { id: "c", name: "c" };
    },
    async createPosition() {
      invoked += 1;
      return { id: "p", revision: 1 };
    },
    async createJd() {
      invoked += 1;
      return {};
    },
    async createSource() {
      invoked += 1;
      return {};
    },
  };

  const constraints = {
    companyNameMaxLength: 10,
    companyLocationMaxLength: 8,
    titleMaxLength: 12,
    jdContentMaxLength: 20,
    jdSourceMaxLength: 10,
  };

  const cases = [
    {
      label: "over-length new company name",
      input: baseInput({
        companyMode: "new",
        existingCompanyId: "",
        newCompanyName: "12345678901",
        title: "Ngắn",
        jdContent: "Ngắn",
        jdSource: "Ngắn",
      }),
      expectedStep: "company",
      expectedField: "companyName",
      expectedFragment: "tối đa 10 ký tự",
    },
    {
      label: "over-length new company location",
      input: baseInput({
        companyMode: "new",
        existingCompanyId: "",
        newCompanyName: "Công ty A",
        newCompanyLocation: "123456789",
        title: "Ngắn",
        jdContent: "Ngắn",
        jdSource: "Ngắn",
      }),
      expectedStep: "company",
      expectedField: "companyLocation",
      expectedFragment: "tối đa 8 ký tự",
    },
    {
      label: "over-length position title blocks before step 1 createCompany",
      input: baseInput({
        companyMode: "new",
        existingCompanyId: "",
        newCompanyName: "Hợp lệ",
        title: "1234567890123",
        jdContent: "Ngắn",
        jdSource: "Ngắn",
      }),
      expectedStep: "position",
      expectedField: "title",
      expectedFragment: "tối đa 12 ký tự",
    },
    {
      label: "over-length JD content blocks before step 1 createCompany",
      input: baseInput({
        companyMode: "new",
        existingCompanyId: "",
        newCompanyName: "Hợp lệ",
        title: "Hợp lệ",
        jdContent: "123456789012345678901",
        jdSource: "Ngắn",
      }),
      expectedStep: "jd",
      expectedField: "jdContent",
      expectedFragment: "tối đa 20 ký tự",
    },
    {
      label: "over-length JD source blocks before step 1 createCompany",
      input: baseInput({
        companyMode: "new",
        existingCompanyId: "",
        newCompanyName: "Hợp lệ",
        title: "Hợp lệ",
        jdContent: "Hợp lệ",
        jdSource: "12345678901",
        jdUsageRight: "Hợp lệ",
      }),
      expectedStep: "jd",
      expectedField: "jdSource",
      expectedFragment: "tối đa 10 ký tự",
    },
  ];

  for (const item of cases) {
    const cp = createQuickCreateCheckpoint(makeKeyGenerator("limit"));
    const direct = validateQuickCreateInput(
      item.input,
      cp,
      ["position.write", "company.write"],
      constraints,
    );
    assert.ok(direct, item.label);
    assert.equal(direct.step, item.expectedStep, item.label);
    assert.equal(direct.field, item.expectedField, item.label);
    assert.ok(direct.message.includes(item.expectedFragment), item.label);

    const outcome = await runQuickCreateFlow(
      item.input,
      cp,
      transport,
      ["position.write", "company.write"],
      constraints,
    );
    assert.equal(outcome.ok, false, item.label);
    assert.equal(outcome.step, item.expectedStep, item.label);
    assert.equal(outcome.field, item.expectedField, item.label);
  }

  assert.equal(
    invoked,
    0,
    "over-length constraints must reject before step 1 with zero transport calls",
  );
});

test("client validation rejects missing inputs and invalid dates before transport", async () => {
  let invoked = 0;
  const transport = {
    async createCompany() {
      invoked += 1;
      return { id: "c", name: "c" };
    },
    async createPosition() {
      invoked += 1;
      return { id: "p", revision: 1 };
    },
    async createJd() {
      invoked += 1;
      return {};
    },
    async createSource() {
      invoked += 1;
      return {};
    },
  };

  const cases = [
    {
      label: "empty new company name",
      input: baseInput({
        companyMode: "new",
        existingCompanyId: "",
        newCompanyName: "   ",
      }),
      expectedStep: "company",
      expectedField: "companyName",
      expectedMessage: "Vui lòng nhập tên công ty.",
    },
    {
      label: "empty existing company selection",
      input: baseInput({
        companyMode: "existing",
        existingCompanyId: "  ",
      }),
      expectedStep: "company",
      expectedField: "existingCompany",
      expectedMessage: "Vui lòng chọn công ty.",
    },
    {
      label: "empty position title",
      input: baseInput({ title: "   " }),
      expectedStep: "position",
      expectedField: "title",
      expectedMessage: "Vui lòng nhập tên vị trí tuyển dụng.",
    },
    {
      label: "malformed referenceDate (DD/MM/YYYY)",
      input: baseInput({ referenceDate: "13/12/2026" }),
      expectedStep: "jd",
      expectedField: "referenceDate",
      expectedMessage: "Ngày tham chiếu cần đúng định dạng YYYY-MM-DD.",
    },
    {
      label: "non-existent calendar referenceDate (2026-02-30)",
      input: baseInput({ referenceDate: "2026-02-30" }),
      expectedStep: "jd",
      expectedField: "referenceDate",
      expectedMessage: "Ngày tham chiếu cần đúng định dạng YYYY-MM-DD.",
    },
    {
      label: "empty jdUsageRight when JD content is non-empty",
      input: baseInput({ jdUsageRight: "   " }),
      expectedStep: "source",
      expectedField: "jdUsageRight",
      expectedMessage: "Vui lòng nhập quyền sử dụng JD.",
    },
  ];

  for (const item of cases) {
    const checkpoint = createQuickCreateCheckpoint(makeKeyGenerator("val"));
    const direct = validateQuickCreateInput(item.input, checkpoint);
    assert.deepEqual(
      direct,
      {
        step: item.expectedStep,
        field: item.expectedField,
        message: item.expectedMessage,
      },
      item.label,
    );

    const outcome = await runQuickCreateFlow(item.input, checkpoint, transport);
    assert.equal(outcome.ok, false, item.label);
    assert.equal(outcome.step, item.expectedStep, item.label);
    assert.equal(outcome.field, item.expectedField, item.label);
    assert.equal(outcome.message, item.expectedMessage, item.label);
  }

  assert.equal(invoked, 0, "transport must never be called on invalid input");
  assert.equal(
    validateQuickCreateInput(baseInput(), createQuickCreateCheckpoint()),
    null,
  );
  assert.equal(
    readQuickCreateErrorMessage(
      { record: { message: "  Lỗi chi tiết  " } },
      "x",
    ),
    "Lỗi chi tiết",
  );
  assert.equal(readQuickCreateErrorMessage(new Error("Lỗi mạng"), "x"), "x");
  assert.equal(readQuickCreateErrorMessage({ message: "Thông báo" }, "x"), "x");
  assert.equal(readQuickCreateErrorMessage(null, "Mặc định"), "Mặc định");
});

test("V11: readQuickCreateErrorMessage and runQuickCreateFlow show only structured record messages and fall back for raw transport errors", async () => {
  const fallback = "Thao tác chưa hoàn tất. Thử lại sau.";

  // Structured server/API errors (carrying `record.message`) are surfaced trimmed.
  assert.equal(
    readQuickCreateErrorMessage(
      { record: { message: "  Lỗi từ máy chủ  " } },
      fallback,
    ),
    "Lỗi từ máy chủ",
  );
  assert.equal(
    readQuickCreateErrorMessage(
      new CompanyRequestError(422, {
        code: "COMPANY_INPUT_INVALID",
        message: "  Tên công ty đã tồn tại.  ",
        field: "name",
        action: "fix_input",
      }),
      fallback,
    ),
    "Tên công ty đã tồn tại.",
  );
  assert.equal(
    readQuickCreateErrorMessage(
      new QuickCreateApiError("  Tên vị trí không hợp lệ.  "),
      fallback,
    ),
    "Tên vị trí không hợp lệ.",
  );
  assert.equal(
    readQuickCreateErrorMessage(
      new QuickCreateStaleError("  Vị trí đã thay đổi.  "),
      fallback,
    ),
    "Vị trí đã thay đổi.",
  );

  // Raw JS/DOM/network/stale-session errors and bare objects without `record` ALWAYS use fallback.
  for (const [label, rawError] of [
    ["TypeError Failed to fetch", new TypeError("Failed to fetch")],
    [
      "DOMException timeout",
      new DOMException("signal timed out", "TimeoutError"),
    ],
    ["STALE_SESSION_REPLY", new Error("STALE_SESSION_REPLY")],
    ["plain object with message only", { message: "Raw message" }],
    ["blank record.message", { record: { message: "   " } }],
    ["null record", { record: null }],
    ["null error", null],
  ]) {
    assert.equal(
      readQuickCreateErrorMessage(rawError, fallback),
      fallback,
      `${label} must fall back to Vietnamese copy`,
    );
  }

  // runQuickCreateFlow across all 3 steps must never leak raw English transport errors.
  const rawErrors = [
    new TypeError("Failed to fetch"),
    new DOMException("signal timed out", "TimeoutError"),
    new Error("STALE_SESSION_REPLY"),
  ];
  const companyFallback =
    "Chưa tạo được công ty. Kiểm tra thông tin và thử lại.";

  for (const rawError of rawErrors) {
    const companyOutcome = await runQuickCreateFlow(
      baseInput({
        companyMode: "new",
        existingCompanyId: "",
        newCompanyName: "Công ty Lỗi Mạng",
      }),
      createQuickCreateCheckpoint(makeKeyGenerator("v11-co")),
      {
        async createCompany() {
          throw rawError;
        },
        async createPosition() {
          throw new Error("unexpected");
        },
        async createJd() {
          throw new Error("unexpected");
        },
        async createSource() {
          throw new Error("unexpected");
        },
      },
      ["position.write", "company.write"],
    );
    assert.equal(companyOutcome.ok, false);
    assert.equal(companyOutcome.step, "company");
    assert.equal(companyOutcome.message, companyFallback);

    const positionOutcome = await runQuickCreateFlow(
      baseInput(),
      createQuickCreateCheckpoint(makeKeyGenerator("v11-pos")),
      {
        async createCompany() {
          throw new Error("unexpected");
        },
        async createPosition() {
          throw rawError;
        },
        async createJd() {
          throw new Error("unexpected");
        },
        async createSource() {
          throw new Error("unexpected");
        },
      },
      ["position.write"],
    );
    assert.equal(positionOutcome.ok, false);
    assert.equal(positionOutcome.step, "position");
    assert.equal(positionOutcome.message, QUICK_CREATE_POSITION_ERROR);

    const jdOutcome = await runQuickCreateFlow(
      baseInput(),
      createQuickCreateCheckpoint(makeKeyGenerator("v11-jd")),
      {
        async createCompany() {
          throw new Error("unexpected");
        },
        async createPosition() {
          return { id: "pos-v11", revision: 1 };
        },
        async createJd() {
          throw rawError;
        },
        async createSource() {
          throw new Error("unexpected");
        },
      },
      ["position.write"],
    );
    assert.equal(jdOutcome.ok, false);
    assert.equal(jdOutcome.step, "jd");
    assert.equal(jdOutcome.stale, undefined);
    assert.equal(jdOutcome.message, QUICK_CREATE_JD_ERROR);

    const sourceOutcome = await runQuickCreateFlow(
      baseInput(),
      createQuickCreateCheckpoint(makeKeyGenerator("v11-src")),
      {
        async createCompany() {
          throw new Error("unexpected");
        },
        async createPosition() {
          return { id: "pos-v11-src", revision: 1 };
        },
        async createJd() {
          return {
            jd: { id: "jd-v11", version: 1 },
            position: { revision: 2 },
          };
        },
        async createSource() {
          throw rawError;
        },
      },
      ["position.write"],
    );
    assert.equal(sourceOutcome.ok, false);
    assert.equal(sourceOutcome.step, "source");
    assert.equal(sourceOutcome.stale, undefined);
    assert.equal(sourceOutcome.message, QUICK_CREATE_SOURCE_ERROR);
  }

  // Structured QuickCreateStaleError preserves both `stale: true` and its server message.
  const staleOutcome = await runQuickCreateFlow(
    baseInput(),
    createQuickCreateCheckpoint(makeKeyGenerator("v11-stale")),
    {
      async createCompany() {
        throw new Error("unexpected");
      },
      async createPosition() {
        return { id: "pos-v11-stale", revision: 1 };
      },
      async createJd() {
        throw new QuickCreateStaleError("Vị trí đã thay đổi.");
      },
      async createSource() {
        throw new Error("unexpected");
      },
    },
    ["position.write"],
  );
  assert.equal(staleOutcome.ok, false);
  assert.equal(staleOutcome.step, "jd");
  assert.equal(staleOutcome.stale, true);
  assert.equal(staleOutcome.message, "Vị trí đã thay đổi.");
});

test("New #9: structured error.field covers all 9 fields and server JD errors mentioning 'Nguồn'/'tối đa' never misbind to fields", async () => {
  const constraints = {
    companyNameMaxLength: 10,
    companyLocationMaxLength: 8,
    titleMaxLength: 12,
    jdContentMaxLength: 20,
    jdSourceMaxLength: 10,
  };

  const allNineFieldCases = [
    {
      field: "companyMode",
      input: baseInput({
        companyMode: "new",
        existingCompanyId: "",
        newCompanyName: "Công ty A",
      }),
      permissions: ["position.write"],
      expectedStep: "company",
    },
    {
      field: "companyMode",
      input: baseInput(),
      permissions: ["position.read"],
      expectedStep: "position",
    },
    {
      field: "existingCompany",
      input: baseInput({ companyMode: "existing", existingCompanyId: "" }),
      permissions: ["position.write"],
      expectedStep: "company",
    },
    {
      field: "companyName",
      input: baseInput({
        companyMode: "new",
        existingCompanyId: "",
        newCompanyName: "",
      }),
      permissions: ["position.write", "company.write"],
      expectedStep: "company",
    },
    {
      field: "companyLocation",
      input: baseInput({
        companyMode: "new",
        existingCompanyId: "",
        newCompanyName: "Hợp lệ",
        newCompanyLocation: "123456789",
      }),
      permissions: ["position.write", "company.write"],
      expectedStep: "company",
    },
    {
      field: "title",
      input: baseInput({ title: "" }),
      permissions: ["position.write"],
      expectedStep: "position",
    },
    {
      field: "jdContent",
      input: baseInput({
        title: "Ngắn",
        jdContent: "123456789012345678901",
        jdSource: "Ngắn",
        jdUsageRight: "Ngắn",
      }),
      permissions: ["position.write"],
      expectedStep: "jd",
    },
    {
      field: "jdSource",
      input: baseInput({
        title: "Ngắn",
        jdContent: "Ngắn",
        jdSource: "12345678901",
        jdUsageRight: "Ngắn",
      }),
      permissions: ["position.write"],
      expectedStep: "jd",
    },
    {
      field: "referenceDate",
      input: baseInput({
        title: "Ngắn",
        jdContent: "Ngắn",
        jdSource: "Ngắn",
        jdUsageRight: "Ngắn",
        referenceDate: "2026-02-30",
      }),
      permissions: ["position.write"],
      expectedStep: "jd",
    },
    {
      field: "jdUsageRight",
      input: baseInput({
        title: "Ngắn",
        jdContent: "Ngắn",
        jdSource: "Ngắn",
        jdUsageRight: "",
      }),
      permissions: ["position.write"],
      expectedStep: "source",
    },
  ];

  const seenFields = new Set();
  for (const item of allNineFieldCases) {
    const result = validateQuickCreateInput(
      item.input,
      createQuickCreateCheckpoint(makeKeyGenerator("f9")),
      item.permissions,
      constraints,
    );
    assert.ok(result, `expected validation error for ${item.field}`);
    assert.equal(result.step, item.expectedStep);
    assert.equal(result.field, item.field);
    seenFields.add(result.field);
  }
  assert.deepEqual([...seenFields].sort(), [
    "companyLocation",
    "companyMode",
    "companyName",
    "existingCompany",
    "jdContent",
    "jdSource",
    "jdUsageRight",
    "referenceDate",
    "title",
  ]);

  // Transport server error whose message contains "Nguồn" and "tối đa" must omit error.field
  const serverJdMessage =
    "Nguồn dữ liệu máy chủ tạm vượt tối đa giới hạn yêu cầu.";
  const transportOutcome = await runQuickCreateFlow(
    baseInput(),
    createQuickCreateCheckpoint(makeKeyGenerator("srv")),
    {
      async createCompany() {
        return { id: "c", name: "c" };
      },
      async createPosition() {
        return { id: "pos-srv", revision: 1 };
      },
      async createJd() {
        throw new QuickCreateApiError(serverJdMessage);
      },
      async createSource() {
        throw new Error("unexpected");
      },
    },
    ["position.write"],
  );
  assert.equal(transportOutcome.ok, false);
  assert.equal(transportOutcome.step, "jd");
  assert.equal(transportOutcome.field, undefined);
  assert.equal(transportOutcome.message, serverJdMessage);

  // SSR QuickPositionFormContent with that server error (field: undefined) must NOT bind
  // aria-invalid to jdSource or jdContent; instead it renders a single summary role="alert".
  const serverJdHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        advancedOpen: true,
        checkpoint: transportOutcome.checkpoint,
        error: {
          step: "jd",
          message: serverJdMessage,
        },
      }),
    ),
  );
  assert.equal(countRole(serverJdHtml, "alert"), 1);
  assert.ok(serverJdHtml.includes(serverJdMessage));
  const jdSourceInput = extractElementsByTag(serverJdHtml, "input").find(
    (el) => el.attrs["aria-label"] === "Nguồn JD",
  );
  const jdContentTextarea = extractElementsByTag(serverJdHtml, "textarea").find(
    (el) => el.attrs["aria-label"] === "Nội dung mô tả công việc (JD)",
  );
  assert.ok(jdSourceInput);
  assert.ok(jdContentTextarea);
  assert.notEqual(
    jdSourceInput.attrs["aria-invalid"],
    "true",
    "server JD error with 'Nguồn' and field=undefined must not bind to jdSource",
  );
  assert.notEqual(
    jdContentTextarea.attrs["aria-invalid"],
    "true",
    "server JD error with 'tối đa' and field=undefined must not bind to jdContent",
  );

  // Similarly, a server company error containing "Địa điểm" with field=undefined must not bind to companyLocation.
  const serverCoMessage = "Địa điểm máy chủ từ chối kết nối tạm thời.";
  const serverCoHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        companyMode: "new",
        newCompanyName: "Công ty A",
        newCompanyLocation: "Hà Nội",
        error: {
          step: "company",
          message: serverCoMessage,
        },
      }),
    ),
  );
  assert.equal(countRole(serverCoHtml, "alert"), 1);
  assert.ok(serverCoHtml.includes(serverCoMessage));
  const locationInput = extractElementsByTag(serverCoHtml, "input").find(
    (el) => el.attrs["aria-label"] === "Văn phòng / địa điểm",
  );
  assert.ok(locationInput);
  assert.notEqual(
    locationInput.attrs["aria-invalid"],
    "true",
    "server company error with 'Địa điểm' and field=undefined must not bind to companyLocation",
  );
});

test("New #6: cross-company handoff enforces authority isolation, 15s TTL expiry, and matching one-shot delivery", () => {
  assert.equal(QUICK_POSITION_HANDOFF_TTL_MS, 15_000);
  const t0 = 1_700_000_000_000;
  clearQuickPositionHandoff();
  assert.equal(consumeQuickPositionHandoff("auth-A", "comp-target", t0), null);

  // Refuses empty authority, companyId, or positionId
  saveQuickPositionHandoff(
    { authority: "  ", companyId: "comp-1", positionId: "pos-1", message: "x" },
    t0,
  );
  assert.equal(consumeQuickPositionHandoff("auth-A", "comp-1", t0), null);
  saveQuickPositionHandoff(
    { authority: "auth-A", companyId: "", positionId: "pos-1", message: "x" },
    t0,
  );
  assert.equal(consumeQuickPositionHandoff("auth-A", "", t0), null);
  saveQuickPositionHandoff(
    { authority: "auth-A", companyId: "comp-1", positionId: " ", message: "x" },
    t0,
  );
  assert.equal(consumeQuickPositionHandoff("auth-A", "comp-1", t0), null);

  // Matching authority + companyId one-shot delivery (and non-matching companyId preserves entry)
  const payload = {
    authority: "auth-A",
    companyId: "comp-target",
    positionId: "pos-created-99",
    message: "Đã tạo vị trí và duyệt mô tả công việc.",
  };
  saveQuickPositionHandoff(payload, t0);
  payload.message = "mutated";

  assert.equal(
    consumeQuickPositionHandoff("auth-A", "comp-other", t0 + 1_000),
    null,
    "different companyId under same authority returns null without clearing",
  );

  // Exact TTL boundary (t0 + 15_000ms) still delivers once
  assert.deepEqual(
    consumeQuickPositionHandoff(
      "auth-A",
      "comp-target",
      t0 + QUICK_POSITION_HANDOFF_TTL_MS,
    ),
    {
      authority: "auth-A",
      companyId: "comp-target",
      positionId: "pos-created-99",
      message: "Đã tạo vị trí và duyệt mô tả công việc.",
      createdAtMs: t0,
    },
  );
  // Second read returns null (one-shot)
  assert.equal(
    consumeQuickPositionHandoff("auth-A", "comp-target", t0 + 100),
    null,
  );

  // Authority isolation: different authority returns null AND clears stored handoff
  saveQuickPositionHandoff(
    {
      authority: "auth-A",
      companyId: "comp-target",
      positionId: "pos-iso",
      message: "Đã tạo vị trí mới.",
    },
    t0,
  );
  assert.equal(
    consumeQuickPositionHandoff("auth-B", "comp-target", t0 + 500),
    null,
  );
  assert.equal(
    consumeQuickPositionHandoff("auth-A", "comp-target", t0 + 600),
    null,
    "mismatched authority must clear pending handoff so stale session state cannot leak",
  );

  // Null/empty authority also clears pending handoff
  saveQuickPositionHandoff(
    {
      authority: "auth-A",
      companyId: "comp-target",
      positionId: "pos-null-auth",
      message: "Đã tạo vị trí mới.",
    },
    t0,
  );
  assert.equal(
    consumeQuickPositionHandoff(null, "comp-target", t0 + 100),
    null,
  );
  assert.equal(
    consumeQuickPositionHandoff("auth-A", "comp-target", t0 + 200),
    null,
  );

  // TTL expiry (> 15_000ms) returns null AND clears stored handoff
  saveQuickPositionHandoff(
    {
      authority: "auth-A",
      companyId: "comp-target",
      positionId: "pos-expired",
      message: "Đã tạo vị trí mới.",
    },
    t0,
  );
  assert.equal(
    consumeQuickPositionHandoff(
      "auth-A",
      "comp-target",
      t0 + QUICK_POSITION_HANDOFF_TTL_MS + 1,
    ),
    null,
  );
  assert.equal(
    consumeQuickPositionHandoff("auth-A", "comp-target", t0 + 500),
    null,
    "expired handoff must be cleared permanently",
  );

  // Clock skew (nowMs < createdAtMs) also clears & returns null
  saveQuickPositionHandoff(
    {
      authority: "auth-A",
      companyId: "comp-target",
      positionId: "pos-future",
      message: "Đã tạo vị trí mới.",
    },
    t0,
  );
  assert.equal(
    consumeQuickPositionHandoff("auth-A", "comp-target", t0 - 1),
    null,
  );
  assert.equal(consumeQuickPositionHandoff("auth-A", "comp-target", t0), null);

  // Explicit clear prevents delivery
  saveQuickPositionHandoff(
    {
      authority: "auth-A",
      companyId: "comp-clear",
      positionId: "pos-clear",
      message: "Đã tạo vị trí mới.",
    },
    t0,
  );
  clearQuickPositionHandoff();
  assert.equal(consumeQuickPositionHandoff("auth-A", "comp-clear", t0), null);
});

test("permission gating: position.write opens for non-admin recruiter; new company requires position.write + company.write", async () => {
  const recruiterPositionOnly = ["position.read", "position.write"];
  assert.equal(canOpenQuickPosition(recruiterPositionOnly), true);
  assert.equal(canCreateCompanyInQuickPosition(recruiterPositionOnly), false);

  const recruiterSet = new Set(["position.write"]);
  assert.equal(canOpenQuickPosition(recruiterSet), true);
  assert.equal(canCreateCompanyInQuickPosition(recruiterSet), false);

  const recruiterWithCompany = [
    "position.read",
    "position.write",
    "company.write",
  ];
  assert.equal(canOpenQuickPosition(recruiterWithCompany), true);
  assert.equal(canCreateCompanyInQuickPosition(recruiterWithCompany), true);

  for (const denied of [
    [],
    ["position.read"],
    ["company.read", "company.write"],
    ["candidate.read", "candidate.write"],
    new Set(["position.read", "company.write"]),
  ]) {
    assert.equal(canOpenQuickPosition(denied), false);
    assert.equal(canCreateCompanyInQuickPosition(denied), false);
  }

  let transportCalls = 0;
  const transport = {
    async createCompany() {
      transportCalls += 1;
      return { id: "c", name: "c" };
    },
    async createPosition() {
      transportCalls += 1;
      return { id: "p", revision: 1 };
    },
    async createJd() {
      transportCalls += 1;
      return {};
    },
    async createSource() {
      transportCalls += 1;
      return {};
    },
  };

  const noWriteOutcome = await runQuickCreateFlow(
    baseInput(),
    createQuickCreateCheckpoint(makeKeyGenerator("perm-no")),
    transport,
    ["position.read", "company.write"],
  );
  assert.equal(noWriteOutcome.ok, false);
  assert.equal(noWriteOutcome.step, "position");

  const noCompanyWriteOutcome = await runQuickCreateFlow(
    baseInput({
      companyMode: "new",
      existingCompanyId: "",
      newCompanyName: "Công ty Bị Chặn",
    }),
    createQuickCreateCheckpoint(makeKeyGenerator("perm-co")),
    transport,
    ["position.write"],
  );
  assert.equal(noCompanyWriteOutcome.ok, false);
  assert.equal(noCompanyWriteOutcome.step, "company");
  assert.equal(
    transportCalls,
    0,
    "unauthorized requests must never invoke transport",
  );
});

// ---------------------------------------------------------------------------
// 2. REAL React SSR behavioral tests (renderToStaticMarkup on quick-create.tsx & workspace.tsx)
// ---------------------------------------------------------------------------

test("SSR QuickPositionDialog returns empty markup when closed or missing position.write; renders dialog for non-admin recruiter with position.write", () => {
  const { session } = makeSessionAndAccess(["position.read", "company.write"]);

  const deniedHtml = renderToStaticMarkup(
    React.createElement(QuickPositionDialog, {
      open: true,
      session,
      permissions: ["position.read", "company.write"],
      onOpenChange: () => {},
      onCreated: () => {},
    }),
  );
  assert.equal(
    deniedHtml,
    "",
    "QuickPositionDialog must render empty markup without position.write",
  );

  const closedHtml = renderToStaticMarkup(
    React.createElement(QuickPositionDialog, {
      open: false,
      session,
      permissions: ["position.read", "position.write", "company.write"],
      onOpenChange: () => {},
      onCreated: () => {},
    }),
  );
  assert.equal(
    closedHtml,
    "",
    "QuickPositionDialog must render empty markup when open={false}",
  );

  const recruiterHtml = renderWithUi(
    React.createElement(QuickPositionDialog, {
      open: true,
      session,
      permissions: ["position.read", "position.write"],
      onOpenChange: () => {},
      onCreated: () => {},
    }),
  );
  assert.ok(
    recruiterHtml.includes('role="dialog"'),
    'must render dialog with role="dialog"',
  );
  assert.ok(
    recruiterHtml.includes('data-cv-screen=""'),
    'dialog portal content must carry data-cv-screen=""',
  );
  assert.ok(recruiterHtml.includes("Tạo vị trí"));
  assert.equal(recruiterHtml.includes("Tạo vị trí nhanh"), false);
  assert.equal(
    recruiterHtml.includes("+ Thêm công ty mới"),
    false,
    "inline new company option must stay hidden when company.write is absent",
  );
});

test("SSR QuickPositionFormContent renders merged company combobox, usage-right input, date input under Nâng cao, compact company mode, and result count status", () => {
  const htmlOpenWithMore = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        companyListOpen: true,
        companiesNextAfter: "cursor-page-2",
      }),
    ),
  );

  // Merged search-and-pick combobox (no separate searchbox or JD status radios)
  const inputs = extractElementsByTag(htmlOpenWithMore, "input");
  const comboboxInput = inputs.find(
    (el) =>
      el.attrs.role === "combobox" &&
      el.attrs["aria-label"] === "Công ty khách hàng",
  );
  assert.ok(comboboxInput, "must render merged role=combobox input");
  assert.equal(
    inputs.some((el) => el.attrs.type === "search"),
    false,
    "must not render a separate searchbox",
  );
  assert.equal(
    htmlOpenWithMore.includes('role="radiogroup"'),
    false,
    "JD status radios must not render",
  );
  assert.ok(htmlOpenWithMore.includes('role="listbox"'));
  assert.ok(htmlOpenWithMore.includes("Tải thêm"));
  assert.ok(htmlOpenWithMore.includes("+ Thêm công ty mới"));
  assert.ok(htmlOpenWithMore.includes("Có 2 công ty, còn thêm kết quả."));

  // Visible editable Quyền sử dụng JD input prefilled with default text
  const usageRightInput = inputs.find(
    (el) => el.attrs["aria-label"] === "Quyền sử dụng JD",
  );
  assert.ok(usageRightInput);
  assert.equal(usageRightInput.attrs.value, QUICK_CREATE_JD_USAGE_RIGHT);

  // Date input inside Nâng cao
  const dateInput = inputs.find(
    (el) => el.attrs["aria-label"] === "Tính số năm kinh nghiệm đến ngày",
  );
  assert.ok(dateInput);
  assert.equal(dateInput.attrs.type, "date");
  assert.ok(htmlOpenWithMore.includes("Để trống nếu không cần."));
  assert.ok(htmlOpenWithMore.includes(">Nâng cao<"));

  // When companiesNextAfter is null, "Tải thêm" must not render
  const htmlNoMore = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        companyListOpen: true,
        companiesNextAfter: null,
        companySearch: "Alpha",
        companies: [sampleCompany("comp-1", "Công ty Mẫu Alpha")],
      }),
    ),
  );
  assert.equal(htmlNoMore.includes(">Tải thêm<"), false);
  assert.ok(htmlNoMore.includes("Tìm thấy 1 công ty."));

  // Compact company-page mode shows one row "Công ty: {name}" + "Đổi" and keeps submit enabled
  const compactHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        companies: [],
        companiesLoading: false,
        defaultCompany: { id: "comp-1", name: "Công ty Mẫu Alpha" },
        companyChanging: false,
      }),
    ),
  );
  assert.ok(compactHtml.includes("Công ty:"));
  assert.ok(compactHtml.includes("Công ty Mẫu Alpha"));
  assert.ok(compactHtml.includes(">Đổi<"));
  const compactSubmit = extractElementsByTag(compactHtml, "button").find(
    (el) => el.attrs.type === "submit",
  );
  assert.notEqual(compactSubmit?.attrs["aria-disabled"], "true");

  // No rubric fields
  assert.equal(
    htmlOpenWithMore.toLowerCase().includes("rubric"),
    false,
    "rendered dialog must not contain rubric fields",
  );
  assert.equal(
    htmlOpenWithMore.includes("Lưu bộ tiêu chí"),
    false,
    "rendered dialog must not contain rubric section",
  );
});

test("SSR QuickPositionFormContent renders strictly ONE persistent role='status' aria-live='polite' and never duplicates error text into two role='alert' regions", () => {
  // Persistent single role="status" across idle, pending, and loading states (#6)
  for (const state of [
    { label: "idle", props: baseFormProps() },
    {
      label: "pending",
      props: baseFormProps({ pending: true }),
    },
    {
      label: "companiesLoading",
      props: baseFormProps({ companiesLoading: true }),
    },
    {
      label: "custom success status",
      props: baseFormProps({ statusAnnouncement: "Đã tạo vị trí thành công." }),
    },
  ]) {
    const html = renderWithUi(
      React.createElement(QuickPositionFormContent, state.props),
    );
    assert.equal(
      countRole(html, "status"),
      1,
      `${state.label}: must render strictly ONE persistent role="status" region`,
    );
    assert.ok(
      html.includes('role="status" aria-live="polite"'),
      `${state.label}: persistent status region must carry aria-live="polite"`,
    );
  }

  // Never duplicate error into two live role="alert" regions across EVERY error scenario (#6)
  const partialCompanyCp = {
    ...createQuickCreateCheckpoint(makeKeyGenerator("pco")),
    companyId: "comp-created",
    companyName: "Công ty Đã Tạo",
  };
  const partialPositionCp = {
    ...partialCompanyCp,
    positionId: "pos-created",
    positionRevision: 1,
  };

  const errorScenarios = [
    {
      label: "existing company missing",
      props: baseFormProps({
        existingCompanyId: "",
        error: {
          step: "company",
          field: "existingCompany",
          message: "Vui lòng chọn công ty.",
        },
      }),
    },
    {
      label: "new company name missing",
      props: baseFormProps({
        companyMode: "new",
        newCompanyName: "",
        error: {
          step: "company",
          field: "companyName",
          message: "Vui lòng nhập tên công ty.",
        },
      }),
    },
    {
      label: "position failure after company succeeded (partial failure)",
      props: baseFormProps({
        checkpoint: partialCompanyCp,
        error: { step: "position", message: "Chưa tạo được vị trí." },
      }),
    },
    {
      label: "invalid referenceDate on JD step",
      props: baseFormProps({
        advancedOpen: true,
        referenceDate: "13/12/2026",
        error: {
          step: "jd",
          field: "referenceDate",
          message: "Ngày tham chiếu cần đúng định dạng YYYY-MM-DD.",
        },
      }),
    },
    {
      label: "invalid referenceDate after position succeeded (partial failure)",
      props: baseFormProps({
        advancedOpen: true,
        checkpoint: partialPositionCp,
        referenceDate: "2026-02-30",
        error: {
          step: "jd",
          field: "referenceDate",
          message: "Ngày tham chiếu cần đúng định dạng YYYY-MM-DD.",
        },
      }),
    },
    {
      label: "new company location over-length",
      props: baseFormProps({
        companyMode: "new",
        newCompanyName: "Công ty A",
        newCompanyLocation: "1234567890",
        error: {
          step: "company",
          field: "companyLocation",
          message: "Địa điểm văn phòng tối đa 8 ký tự.",
        },
      }),
    },
    {
      label: "jdSource over-length",
      props: baseFormProps({
        advancedOpen: true,
        jdSource: "12345678901",
        error: {
          step: "jd",
          field: "jdSource",
          message: "Nguồn mô tả công việc tối đa 10 ký tự.",
        },
      }),
    },
    {
      label: "jdContent over-length",
      props: baseFormProps({
        jdContent: "123456789012345678901",
        error: {
          step: "jd",
          field: "jdContent",
          message: "Nội dung mô tả công việc tối đa 20 ký tự.",
        },
      }),
    },
    {
      label: "jdUsageRight missing",
      props: baseFormProps({
        jdUsageRight: "",
        error: {
          step: "source",
          field: "jdUsageRight",
          message: "Vui lòng nhập quyền sử dụng JD.",
        },
      }),
    },
    {
      label: "server failure on JD step after position succeeded",
      props: baseFormProps({
        checkpoint: partialPositionCp,
        error: { step: "jd", message: "Máy chủ tạm thời quá tải." },
      }),
    },
  ];

  for (const scenario of errorScenarios) {
    const html = renderWithUi(
      React.createElement(QuickPositionFormContent, scenario.props),
    );
    assert.equal(
      countRole(html, "alert"),
      1,
      `${scenario.label}: must render strictly ONE live role="alert" region (zero duplicate alerts)`,
    );
    assert.ok(
      html.includes(scenario.props.error.message),
      `${scenario.label}: must render the error message visibly`,
    );
  }
});

test("SSR QuickPositionFormContent enforces disabledFocusable on pending & empty search (New #4), pure controlled <details open={advancedOpen}> (New #10), and partial-creation recovery controls", () => {
  // Pending submit keeps focusability via aria-disabled="true" without hard disabled (#4)
  const pendingHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({ pending: true }),
    ),
  );
  const buttons = extractElementsByTag(pendingHtml, "button");
  const submitButton = buttons.find((el) => el.attrs.type === "submit");
  assert.ok(submitButton, "must render submit button");
  assert.equal(
    submitButton.attrs["aria-disabled"],
    "true",
    "submit button must use disabledFocusable (aria-disabled='true') while pending",
  );
  assert.equal(
    "disabled" in submitButton.attrs,
    false,
    "submit button must not use hard HTML disabled attribute while pending",
  );
  assert.ok(pendingHtml.includes("Đang lưu thông tin vị trí..."));

  // New #4: empty search result disables submit even when existingCompanyId was previously set
  const emptySearchHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        companySearch: "Không tồn tại",
        companies: [],
        existingCompanyId: "comp-1",
      }),
    ),
  );
  const emptySearchSubmit = extractElementsByTag(
    emptySearchHtml,
    "button",
  ).find((el) => el.attrs.type === "submit");
  assert.ok(emptySearchSubmit, "must render submit button on empty search");
  assert.equal(
    emptySearchSubmit.attrs["aria-disabled"],
    "true",
    "submit button must be disabled (aria-disabled='true') when company search has zero matches",
  );
  assert.ok(emptySearchHtml.includes("Không tìm thấy công ty phù hợp"));

  // New #10: pure controlled <details open={advancedOpen}> (no OR-desync when advancedOpen=false)
  const closedDetailsWithErrorHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        advancedOpen: false,
        referenceDate: "13/12/2026",
        error: {
          step: "jd",
          field: "referenceDate",
          message: "Ngày tham chiếu cần đúng định dạng YYYY-MM-DD.",
        },
      }),
    ),
  );
  const closedDetails = extractElementsByTag(
    closedDetailsWithErrorHtml,
    "details",
  );
  assert.equal(closedDetails.length, 1);
  assert.equal(
    "open" in closedDetails[0].attrs,
    false,
    "<details> must follow pure open={advancedOpen} (closed when advancedOpen=false even if error is present)",
  );

  const openDetailsHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        advancedOpen: true,
        referenceDate: "13/12/2026",
        error: {
          step: "jd",
          field: "referenceDate",
          message: "Ngày tham chiếu cần đúng định dạng YYYY-MM-DD.",
        },
      }),
    ),
  );
  const openDetails = extractElementsByTag(openDetailsHtml, "details");
  assert.equal(openDetails.length, 1);
  assert.equal(
    "open" in openDetails[0].attrs,
    true,
    "<details open> must render when advancedOpen=true",
  );

  // Partial creation recovery buttons (#2)
  const partialCompanyHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        checkpoint: {
          ...createQuickCreateCheckpoint(makeKeyGenerator("rec-co")),
          companyId: "comp-partial",
          companyName: "Công ty Tạm",
        },
        closeConfirmVisible: true,
      }),
    ),
  );
  assert.ok(partialCompanyHtml.includes("Mở công ty vừa tạo"));
  assert.ok(partialCompanyHtml.includes("Bắt đầu lại từ đầu"));
  assert.ok(partialCompanyHtml.includes("Vẫn đóng và giữ tiến trình"));

  const partialPositionHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        checkpoint: {
          ...createQuickCreateCheckpoint(makeKeyGenerator("rec-pos")),
          companyId: "comp-partial",
          companyName: "Công ty Tạm",
          positionId: "pos-partial",
          positionRevision: 1,
        },
      }),
    ),
  );
  assert.ok(partialPositionHtml.includes("Mở vị trí vừa tạo"));
  assert.ok(partialPositionHtml.includes("Bắt đầu lại từ đầu"));
});

test("SSR quick position: a locked company step neither waits on nor announces the company list", () => {
  const lockedCheckpoint = {
    ...createQuickCreateCheckpoint(makeKeyGenerator("locked")),
    companyId: "comp-locked",
    companyName: "Công ty Đã Chọn",
    positionId: "pos-locked",
    positionRevision: 1,
  };
  const submitOf = (html) =>
    extractElementsByTag(html, "button").find(
      (el) => el.attrs.type === "submit",
    );

  for (const listState of [
    { companiesLoading: true, companiesError: null },
    { companiesLoading: false, companiesError: "Chưa tải được công ty." },
  ]) {
    const lockedHtml = renderWithUi(
      React.createElement(
        QuickPositionFormContent,
        baseFormProps({
          companies: [],
          checkpoint: lockedCheckpoint,
          ...listState,
        }),
      ),
    );
    const submit = submitOf(lockedHtml);
    assert.ok(submit, "locked company step must still render submit");
    assert.equal(
      "aria-disabled" in submit.attrs &&
        submit.attrs["aria-disabled"] === "true",
      false,
      `submit must not wait on the company list once the company step is locked (${JSON.stringify(listState)})`,
    );
    assert.equal(lockedHtml.includes("Đang tải danh sách công ty"), false);
    assert.equal(lockedHtml.includes("Chưa tải được công ty."), false);
  }

  // The same list states still hold back submit while the company step is open.
  const openHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({ companies: [], companiesLoading: true }),
    ),
  );
  assert.equal(submitOf(openHtml)?.attrs["aria-disabled"], "true");

  // The dialog itself starts without loading the list when reopened on a locked checkpoint.
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);
  const dialogHtml = renderWithUi(
    React.createElement(QuickPositionDialog, {
      open: true,
      session,
      permissions: ["position.read", "position.write"],
      defaultCompanyId: "comp-locked",
      checkpoint: lockedCheckpoint,
      onOpenChange: () => {},
      onCreated: () => {},
    }),
  );
  assert.ok(dialogHtml.includes("Công ty Đã Chọn"));
  assert.equal(dialogHtml.includes("Đang tải danh sách công ty"), false);
  const dialogSubmit = submitOf(dialogHtml);
  assert.ok(dialogSubmit);
  assert.equal(dialogSubmit.attrs["aria-disabled"] === "true", false);
  assert.ok(dialogHtml.includes("Tiếp tục lưu JD"));
});

test("SSR PositionWorkspace enforces canRead && canQuickCreate gating and renders the single create trigger", () => {
  const buttonsOf = (html) =>
    [
      ...html.matchAll(
        /<button\b([^>]*)>((?:(?!<\/button>)[\s\S])*)<\/button>/gu,
      ),
    ].map((match) => ({ attrs: match[1], label: match[2].trim() }));

  // Case A: position.write WITHOUT position.read -> denied notice only, ZERO "Tạo vị trí" (#11)
  const writeOnly = makeSessionAndAccess(["position.write", "company.write"]);
  const writeOnlyHtml = renderWithUi(
    React.createElement(PositionWorkspace, {
      session: writeOnly.session,
      access: writeOnly.access,
      companyId: "comp-1",
      archived: false,
      onOpenIntake: () => {},
    }),
  );
  assert.ok(writeOnlyHtml.includes("Chưa có quyền xem vị trí tuyển dụng"));
  assert.equal(
    buttonsOf(writeOnlyHtml).some((button) => button.label === "Tạo vị trí"),
    false,
    "must never render 'Tạo vị trí' inside denied StateNotice when position.read is missing",
  );
  assert.equal(writeOnlyHtml.includes("Tạo vị trí nhanh"), false);

  // Case B: position.read WITHOUT position.write -> no create trigger
  const readOnly = makeSessionAndAccess(["position.read"]);
  const readOnlyHtml = renderWithUi(
    React.createElement(PositionWorkspace, {
      session: readOnly.session,
      access: readOnly.access,
      companyId: "comp-1",
      archived: false,
      onOpenIntake: () => {},
    }),
  );
  assert.equal(
    buttonsOf(readOnlyHtml).some((button) => button.label === "Tạo vị trí"),
    false,
  );
  assert.equal(readOnlyHtml.includes("Tạo vị trí nhanh"), false);
  assert.equal(readOnlyHtml.includes("Tạo vị trí mới"), false);
  assert.ok(
    readOnlyHtml.includes('data-cv-screen=""'),
    'workspace root must mark data-cv-screen=""',
  );
  assert.ok(readOnlyHtml.includes('role="region"'));
  assert.ok(readOnlyHtml.includes('aria-label="Vị trí và tiêu chí đánh giá"'));

  // Case C: non-admin recruiter with position.read + position.write -> single "Tạo vị trí" trigger
  const recruiter = makeSessionAndAccess(
    ["position.read", "position.write"],
    "recruiter",
  );
  const recruiterHtml = renderWithUi(
    React.createElement(PositionWorkspace, {
      session: recruiter.session,
      access: recruiter.access,
      companyId: "comp-1",
      archived: false,
      onOpenIntake: () => {},
    }),
  );
  assert.ok(
    recruiterHtml.includes('data-cv-screen=""'),
    'recruiter workspace must mark root with data-cv-screen=""',
  );
  assert.equal(
    buttonsOf(recruiterHtml).filter((button) => button.label === "Tạo vị trí")
      .length,
    1,
    "workspace must render a single 'Tạo vị trí' trigger when canRead && canQuickCreate",
  );
  assert.equal(recruiterHtml.includes("Tạo vị trí nhanh"), false);
  assert.equal(recruiterHtml.includes("Tạo vị trí mới"), false);
});

// ---------------------------------------------------------------------------
// Kept quick position progress (Codex #69: "Vẫn đóng và giữ tiến trình")
// ---------------------------------------------------------------------------

function partialJdCheckpoint(prefix) {
  return {
    ...createQuickCreateCheckpoint(makeKeyGenerator(prefix)),
    companyId: "comp-1",
    companyName: "Công ty Mẫu Alpha",
    positionId: "pos-kept",
    positionRevision: 1,
    submittedFingerprints: { position: "fp-position", jd: "fp-jd" },
  };
}

function keptDraft(jdContent) {
  return {
    companyMode: "existing",
    existingCompanyId: "comp-1",
    newCompanyName: "",
    newCompanyLocation: "",
    title: "Kỹ sư dữ liệu",
    jdContent,
    jdSource: "",
    jdUsageRight: QUICK_CREATE_JD_USAGE_RIGHT,
    referenceDate: "",
  };
}

function acceptIdentity(session, overrides = {}) {
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "synthetic-recruiter",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
    ...overrides,
  };
  assert.equal(
    session.accept(session.ticket(), {
      token: "synthetic-ssr-token",
      identity,
    }),
    true,
  );
  return identity;
}

test("kept quick position progress survives the workspace, only for the same account, tenant and company", () => {
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);
  const authority = staffAuthorityKey(session);
  const checkpoint = partialJdCheckpoint("kept");
  const draft = keptDraft("JD chưa lưu được.");

  keepQuickPositionProgress(session, authority, "comp-1", {
    checkpoint,
    draft,
  });
  const kept = keptQuickPositionProgress(session, "comp-1");
  assert.ok(kept, "the partial progress is kept for the same company");
  assert.deepEqual(kept.checkpoint.keys, checkpoint.keys);
  assert.equal(kept.checkpoint.positionId, "pos-kept");
  assert.deepEqual(kept.checkpoint.submittedFingerprints, {
    position: "fp-position",
    jd: "fp-jd",
  });
  assert.equal(kept.draft?.jdContent, "JD chưa lưu được.");
  assert.equal(keptQuickPositionProgress(session, "comp-2"), null);

  // A write from a workspace of another (stale) authority is ignored.
  keepQuickPositionProgress(session, "stale-authority", "comp-2", {
    checkpoint,
    draft,
  });
  assert.equal(keptQuickPositionProgress(session, "comp-2"), null);

  // An untouched form, or the dialog finishing, forgets the progress.
  keepQuickPositionProgress(session, authority, "comp-1", {
    checkpoint: createQuickCreateCheckpoint(makeKeyGenerator("fresh")),
    draft: null,
  });
  assert.equal(keptQuickPositionProgress(session, "comp-1"), null);
  keepQuickPositionProgress(session, authority, "comp-1", {
    checkpoint,
    draft,
  });
  keepQuickPositionProgress(session, authority, "comp-1", null);
  assert.equal(keptQuickPositionProgress(session, "comp-1"), null);

  // Another account (or tenant) on the same session never sees it.
  keepQuickPositionProgress(session, authority, "comp-1", {
    checkpoint,
    draft,
  });
  acceptIdentity(session, {
    user_id: "00000000-0000-4000-8000-000000000009",
    session_id: "00000000-0000-4000-8000-000000000010",
  });
  assert.equal(keptQuickPositionProgress(session, "comp-1"), null);
  acceptIdentity(session);
  assert.equal(
    keptQuickPositionProgress(session, "comp-1"),
    null,
    "an account change drops the progress for good, not only hides it",
  );

  keepQuickPositionProgress(session, staffAuthorityKey(session), "comp-1", {
    checkpoint,
    draft,
  });
  acceptIdentity(session, {
    tenant_id: "00000000-0000-4000-8000-000000000020",
  });
  assert.equal(keptQuickPositionProgress(session, "comp-1"), null);

  // Signing out clears it as well.
  acceptIdentity(session);
  keepQuickPositionProgress(session, staffAuthorityKey(session), "comp-1", {
    checkpoint,
    draft,
  });
  assert.ok(keptQuickPositionProgress(session, "comp-1"));
  session.clear();
  assert.equal(keptQuickPositionProgress(session, "comp-1"), null);
  assert.equal(
    keepQuickPositionProgress(session, authority, "comp-1", {
      checkpoint,
      draft,
    }),
    undefined,
  );
  assert.equal(keptQuickPositionProgress(session, "comp-1"), null);
});

test("SSR PositionWorkspace mounted again offers the kept quick position progress and reopens it with the same keys and JD", () => {
  const permissions = ["position.read", "position.write"];
  const { session, access } = makeSessionAndAccess(permissions);
  const authority = staffAuthorityKey(session);
  const checkpoint = partialJdCheckpoint("remount");
  keepQuickPositionProgress(session, authority, "comp-1", {
    checkpoint,
    draft: keptDraft("JD giữ lại sau khi rời màn hình."),
  });

  const html = renderWithUi(
    React.createElement(PositionWorkspace, {
      session,
      access,
      companyId: "comp-1",
      archived: false,
      onOpenIntake: () => {},
    }),
  );
  assert.ok(
    html.includes("Đang giữ tiến trình tạo vị trí"),
    "the kept progress is announced on the workspace",
  );
  assert.ok(
    html.includes("Vị trí đã được tạo nhưng mô tả công việc chưa lưu."),
  );
  assert.ok(html.includes("Tiếp tục tạo vị trí"));

  // Another company's workspace shows nothing kept.
  const otherHtml = renderWithUi(
    React.createElement(PositionWorkspace, {
      session,
      access,
      companyId: "comp-2",
      archived: false,
      onOpenIntake: () => {},
    }),
  );
  assert.equal(otherHtml.includes("Đang giữ tiến trình tạo vị trí"), false);

  // The dialog reopened from what was kept resumes the JD step with its text.
  const kept = keptQuickPositionProgress(session, "comp-1");
  assert.ok(kept);
  const dialogHtml = renderWithUi(
    React.createElement(QuickPositionDialog, {
      open: true,
      session,
      permissions,
      defaultCompanyId: "comp-1",
      checkpoint: kept.checkpoint,
      draft: kept.draft,
      onOpenChange: () => {},
      onCreated: () => {},
    }),
  );
  assert.ok(dialogHtml.includes("Tiếp tục lưu JD"));
  assert.ok(dialogHtml.includes("JD giữ lại sau khi rời màn hình."));
  assert.ok(dialogHtml.includes("Kỹ sư dữ liệu"));
});

test("SSR quick position: a failed company list holds back only the existing-company mode, with its retry in both modes", () => {
  const submitOf = (html) =>
    extractElementsByTag(html, "button").find(
      (el) => el.attrs.type === "submit",
    );
  const listError = "Danh sách công ty tạm thời không tải được.";

  // New company mode: submit stays available while the list is loading or failed.
  for (const listState of [
    { companiesLoading: true, companiesError: null },
    { companiesLoading: false, companiesError: listError },
  ]) {
    const html = renderWithUi(
      React.createElement(
        QuickPositionFormContent,
        baseFormProps({
          companies: [],
          companyMode: "new",
          existingCompanyId: "",
          newCompanyName: "Công ty Mới",
          ...listState,
        }),
      ),
    );
    const submit = submitOf(html);
    assert.ok(submit);
    assert.equal(
      submit.attrs["aria-disabled"] === "true",
      false,
      `a new company must not wait on the company list (${JSON.stringify(listState)})`,
    );
  }

  const newModeHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        companies: [],
        companyMode: "new",
        existingCompanyId: "",
        newCompanyName: "Công ty Mới",
        companiesError: listError,
      }),
    ),
  );
  assert.ok(newModeHtml.includes("Chưa tải được danh sách công ty có sẵn"));
  assert.ok(newModeHtml.includes("Bạn vẫn tạo được công ty mới."));
  assert.ok(newModeHtml.includes("Thử lại tải công ty"));

  // Existing company mode: the failure disables submit and shows its error and retry.
  const existingHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        companies: [],
        existingCompanyId: "",
        companiesError: listError,
      }),
    ),
  );
  assert.equal(submitOf(existingHtml)?.attrs["aria-disabled"], "true");
  assert.ok(existingHtml.includes(listError));
  assert.ok(existingHtml.includes("Thử lại tải công ty"));
  assert.ok(existingHtml.includes("+ Thêm công ty mới"));
});

// ---------------------------------------------------------------------------
// Stale kept progress and the company list retry (review of #69 fixes)
// ---------------------------------------------------------------------------

test("a JD step whose position was archived, removed or changed is reported as stale", async () => {
  for (const [status, error] of [
    [404, { code: "POSITION_NOT_FOUND" }],
    [410, null],
    [409, { code: "POSITION_ARCHIVED" }],
    [409, { code: "POSITION_PARENT_ARCHIVED" }],
    [409, { code: "POSITION_REVISION_CONFLICT" }],
    [409, { record: { code: "JD_LINEAGE_CONFLICT" } }],
    [409, { code: "SOURCE_LINEAGE_CONFLICT" }],
  ]) {
    assert.equal(
      isQuickCreateStaleFailure(status, error),
      true,
      `${String(status)} ${JSON.stringify(error)} cannot be retried as is`,
    );
  }
  for (const [status, error] of [
    [409, { code: "IDEMPOTENCY_CONFLICT" }],
    [409, { code: "ROLE_COMMAND_RECONCILIATION_REQUIRED" }],
    [409, null],
    [503, { code: "POSITION_ARCHIVED" }],
    [422, { code: "POSITION_INPUT_INVALID" }],
  ]) {
    assert.equal(
      isQuickCreateStaleFailure(status, error),
      false,
      `${String(status)} ${JSON.stringify(error)} stays retryable`,
    );
  }

  const checkpoint = {
    ...createQuickCreateCheckpoint(makeKeyGenerator("stale")),
    companyId: "comp-1",
    companyName: "Công ty Mẫu Alpha",
    positionId: "pos-stale",
    positionRevision: 1,
  };
  const transport = (failure) => ({
    async createCompany() {
      throw new Error("unexpected company step");
    },
    async createPosition() {
      throw new Error("unexpected position step");
    },
    async createJd() {
      throw failure;
    },
    async createSource() {
      throw new Error("unexpected source step");
    },
  });
  const stale = await runQuickCreateFlow(
    baseInput(),
    checkpoint,
    transport(
      new QuickCreateStaleError(
        "Vị trí hoặc công ty đã được lưu trữ; không thể tạo việc mới.",
      ),
    ),
    new Set(["position.write"]),
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.step, "jd");
  assert.equal(stale.stale, true);
  assert.equal(
    stale.message,
    "Vị trí hoặc công ty đã được lưu trữ; không thể tạo việc mới.",
  );
  assert.equal(stale.checkpoint.positionId, "pos-stale");

  const transient = await runQuickCreateFlow(
    baseInput(),
    checkpoint,
    transport(new Error("Máy chủ tạm thời quá tải.")),
    new Set(["position.write"]),
  );
  assert.equal(transient.ok, false);
  assert.equal(transient.stale, undefined);
  assert.equal(
    transient.checkpoint.keys.jd,
    stale.checkpoint.keys.jd,
    "both failures keep the same JD key",
  );
});

test("SSR quick position: a stale JD step offers opening the position or starting over, never the doomed retry", () => {
  const checkpoint = {
    ...createQuickCreateCheckpoint(makeKeyGenerator("stale-ssr")),
    companyId: "comp-1",
    companyName: "Công ty Mẫu Alpha",
    positionId: "pos-stale",
    positionRevision: 1,
  };
  const render = (stale) =>
    renderWithUi(
      React.createElement(
        QuickPositionFormContent,
        baseFormProps({
          checkpoint,
          error: {
            step: "jd",
            message:
              "Vị trí hoặc công ty đã được lưu trữ; không thể tạo việc mới.",
            stale,
          },
        }),
      ),
    );
  const submitOf = (html) =>
    extractElementsByTag(html, "button").find(
      (el) => el.attrs.type === "submit",
    );

  const staleHtml = render(true);
  assert.equal(submitOf(staleHtml)?.attrs["aria-disabled"], "true");
  assert.ok(staleHtml.includes("thử lại cũng không lưu được mô tả công việc"));
  assert.ok(staleHtml.includes("Bắt đầu lại từ đầu"));
  assert.ok(staleHtml.includes("Mở vị trí vừa tạo"));
  assert.ok(
    staleHtml.includes(
      "Vị trí hoặc công ty đã được lưu trữ; không thể tạo việc mới.",
    ),
  );

  const retryableHtml = render(undefined);
  assert.notEqual(submitOf(retryableHtml)?.attrs["aria-disabled"], "true");
  assert.ok(retryableHtml.includes("Thử lại lưu JD"));
  assert.equal(
    retryableHtml.includes("thử lại cũng không lưu được mô tả công việc"),
    false,
  );
});

test("SSR quick position: a failed company list keeps its retry mounted while it reloads and the status line reads the outcome", () => {
  const listError = "Danh sách công ty tạm thời không tải được.";
  const statusOf = (html) =>
    /<div class="sr-only" role="status" aria-live="polite">([^<]*)<\/div>/u.exec(
      html,
    )?.[1];
  const retryOf = (html) =>
    extractElementsByTag(html, "button").find((el) =>
      html
        .slice(html.indexOf(el.raw))
        .startsWith(el.raw + "Thử lại tải công ty"),
    );

  for (const mode of ["existing", "new"]) {
    const props = {
      companies: [],
      companyMode: mode,
      existingCompanyId: "",
      newCompanyName: mode === "new" ? "Công ty Mới" : "",
      companiesError: listError,
    };
    const failed = renderWithUi(
      React.createElement(QuickPositionFormContent, baseFormProps(props)),
    );
    assert.equal(statusOf(failed), listError, `${mode}: the failure is read`);
    assert.equal(
      countRole(failed, "alert"),
      0,
      `${mode}: the notice does not repeat the status line`,
    );
    const idleRetry = retryOf(failed);
    assert.ok(idleRetry, `${mode}: the retry is offered`);
    assert.notEqual(idleRetry.attrs["aria-disabled"], "true");

    const reloading = renderWithUi(
      React.createElement(
        QuickPositionFormContent,
        baseFormProps({ ...props, companiesLoading: true }),
      ),
    );
    const busyRetry = retryOf(reloading);
    assert.ok(busyRetry, `${mode}: the retry stays mounted while it reloads`);
    assert.equal(busyRetry.attrs["aria-disabled"], "true");
    assert.equal(statusOf(reloading), "Đang tải danh sách công ty...");
  }
});

test("SSR quick position: a kept company that is gone is not replaced; the user is told and chooses again", () => {
  const title = "Công ty đã chọn trước đó không còn khả dụng";
  const announcement = `${title}. Hãy chọn lại công ty khách hàng.`;
  const statusOf = (html) =>
    /<div class="sr-only" role="status" aria-live="polite">([^<]*)<\/div>/u.exec(
      html,
    )?.[1];
  const submitOf = (html) =>
    extractElementsByTag(html, "button").find(
      (el) => el.attrs.type === "submit",
    );
  const render = (overrides) =>
    renderWithUi(
      React.createElement(
        QuickPositionFormContent,
        baseFormProps({
          existingCompanyId: "",
          savedCompanyUnavailable: true,
          ...overrides,
        }),
      ),
    );

  const gone = render({});
  assert.ok(gone.includes(title), "the notice names what happened");
  assert.ok(gone.includes("Hãy chọn lại công ty khách hàng"));
  assert.equal(statusOf(gone), announcement, "the status line reads it once");
  assert.equal(
    countRole(gone, "alert"),
    0,
    "the notice does not repeat the status line",
  );
  assert.equal(
    submitOf(gone)?.attrs["aria-disabled"],
    "true",
    "no position is created until a company is chosen",
  );
  const combobox = extractElementsByTag(gone, "input").find(
    (el) =>
      el.attrs.role === "combobox" &&
      el.attrs["aria-label"] === "Công ty khách hàng",
  );
  assert.ok(combobox, "the active companies stay on offer");
  assert.equal(
    combobox.attrs.value,
    "",
    "no other company is selected in its place",
  );
  assert.equal(combobox.attrs.placeholder, "Tìm và chọn công ty khách hàng...");

  // Choosing a company again clears the notice and the block.
  const chosen = render({
    existingCompanyId: "comp-2",
    savedCompanyUnavailable: false,
  });
  assert.equal(chosen.includes(title), false);
  assert.notEqual(submitOf(chosen)?.attrs["aria-disabled"], "true");
  assert.equal(statusOf(chosen), "");

  // A new company does not depend on the gone one.
  const newMode = render({
    companyMode: "new",
    newCompanyName: "Công ty Mới",
  });
  assert.ok(newMode.includes(title));
  assert.notEqual(submitOf(newMode)?.attrs["aria-disabled"], "true");
  // The hint matches the screen: there is nothing to choose again here.
  assert.equal(newMode.includes("Hãy chọn lại công ty khách hàng"), false);
  assert.ok(newMode.includes("Vị trí sẽ thuộc công ty mới bạn nhập bên dưới."));
  assert.equal(
    statusOf(newMode),
    `${title}. Vị trí sẽ thuộc công ty mới bạn nhập.`,
  );
  // Switched to a new company because no active company is left.
  const noneLeft = render({
    companies: [],
    companyMode: "new",
  });
  assert.ok(noneLeft.includes(title));
  assert.equal(noneLeft.includes("Hãy chọn lại công ty khách hàng"), false);

  // A locked company step has its company already; nothing is said.
  const locked = render({
    checkpoint: {
      ...createQuickCreateCheckpoint(makeKeyGenerator("gone")),
      companyId: "comp-created",
      companyName: "Công ty Đã Tạo",
    },
  });
  assert.equal(locked.includes(title), false);
  assert.equal(statusOf(locked), "");

  // A list failure is read before it; the retry still blocks submit.
  const failed = render({
    companies: [],
    companiesError: "Danh sách công ty tạm thời không tải được.",
  });
  assert.equal(statusOf(failed), "Danh sách công ty tạm thời không tải được.");
  assert.equal(submitOf(failed)?.attrs["aria-disabled"], "true");
});

function deferred() {
  let resolve = () => {};
  let reject = () => {};
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

test("onCheckpoint hands over a copy of the checkpoint as each step finishes, never for a failed step", async () => {
  const seen = [];
  const outcome = await runQuickCreateFlow(
    baseInput({
      companyMode: "new",
      existingCompanyId: "",
      newCompanyName: "Công ty Mới",
      newCompanyLocation: "Huế",
    }),
    createQuickCreateCheckpoint(makeKeyGenerator("steps")),
    {
      async createCompany() {
        return { id: "comp-new", name: "Công ty Mới" };
      },
      async createPosition() {
        return { id: "pos-new", revision: 1 };
      },
      async createJd() {
        return { jd: { id: "jd-new", version: 1 }, position: { revision: 2 } };
      },
      async createSource() {
        return { source: { id: "src-new" }, position_revision: 3 };
      },
    },
    ["position.read", "position.write", "company.write"],
    undefined,
    undefined,
    (checkpoint) => {
      seen.push(checkpoint);
    },
  );
  assert.equal(outcome.ok, true);
  assert.equal(seen.length, 4, "one checkpoint per finished step");
  assert.deepEqual(
    seen.map((checkpoint) => [
      checkpoint.companyId,
      checkpoint.positionId,
      checkpoint.jdSaved,
      checkpoint.sourceSaved,
      Object.keys(checkpoint.submittedFingerprints).sort(),
    ]),
    [
      ["comp-new", null, false, false, ["company"]],
      ["comp-new", "pos-new", false, false, ["company", "position"]],
      ["comp-new", "pos-new", true, false, ["company", "jd", "position"]],
      [
        "comp-new",
        "pos-new",
        true,
        true,
        ["company", "jd", "position", "source"],
      ],
    ],
  );
  for (const checkpoint of seen) {
    assert.deepEqual(checkpoint.keys, {
      company: "steps-1",
      position: "steps-2",
      jd: "steps-3",
      source: "steps-4",
    });
    assert.notEqual(checkpoint, outcome.checkpoint, "a copy, not the live one");
  }
  seen[0].keys.position = "tampered";
  seen[0].submittedFingerprints.position = "tampered";
  assert.equal(outcome.checkpoint.keys.position, "steps-2");
  assert.notEqual(
    outcome.checkpoint.submittedFingerprints.position,
    "tampered",
  );

  const failedSteps = [];
  const failed = await runQuickCreateFlow(
    baseInput(),
    createQuickCreateCheckpoint(makeKeyGenerator("fail")),
    {
      async createCompany() {
        throw new Error("unexpected");
      },
      async createPosition() {
        throw new Error("Máy chủ tạm thời quá tải.");
      },
      async createJd() {
        throw new Error("unexpected");
      },
      async createSource() {
        throw new Error("unexpected");
      },
    },
    ["position.read", "position.write"],
    undefined,
    undefined,
    (checkpoint) => {
      failedSteps.push(checkpoint);
    },
  );
  assert.equal(failed.ok, false);
  assert.equal(failed.step, "position");
  assert.deepEqual(failedSteps, [], "a failed step hands nothing over");
});

test("a step that finishes after its screen left is kept for the session, so coming back never resends it with another payload", async () => {
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);
  const authority = staffAuthorityKey(session);
  const draft = keptDraft("JD gửi khi màn hình đã đóng.");
  // Writes through the session store only: nothing here depends on a mounted screen.
  const keepStep = (checkpoint) => {
    keepQuickPositionProgress(session, authority, "comp-1", {
      checkpoint,
      draft,
    });
  };
  const heldPosition = deferred();
  const calls = [];
  let jdAttempts = 0;
  const transport = {
    async createCompany() {
      throw new Error("unexpected");
    },
    async createPosition(companyId, body, key) {
      calls.push({ op: "createPosition", companyId, body, key });
      return heldPosition.promise;
    },
    async createJd(companyId, positionId, body, key) {
      calls.push({ op: "createJd", positionId, body, key });
      jdAttempts += 1;
      if (jdAttempts === 1) throw new Error("Máy chủ tạm thời quá tải.");
      return { jd: { id: "jd-away", version: 1 }, position: { revision: 2 } };
    },
    async createSource() {
      return { source: { id: "src-away" }, position_revision: 3 };
    },
  };
  const input = baseInput({
    title: "Kỹ sư dữ liệu",
    jdContent: "JD gửi khi màn hình đã đóng.",
  });
  const start = createQuickCreateCheckpoint(makeKeyGenerator("away"));
  const run = runQuickCreateFlow(
    input,
    start,
    transport,
    ["position.read", "position.write"],
    undefined,
    undefined,
    keepStep,
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(
    keptQuickPositionProgress(session, "comp-1"),
    null,
    "nothing is kept for a step still waiting",
  );

  heldPosition.resolve({ id: "pos-away", revision: 1 });
  const outcome = await run;
  assert.equal(outcome.ok, false);
  assert.equal(outcome.step, "jd");

  const kept = keptQuickPositionProgress(session, "comp-1");
  assert.ok(kept, "the finished position step is kept at once");
  assert.equal(kept.checkpoint.positionId, "pos-away");
  assert.equal(kept.checkpoint.companyId, "comp-1");
  assert.equal(kept.checkpoint.keys.position, "away-2");
  assert.ok(kept.checkpoint.submittedFingerprints.position);
  assert.equal(kept.draft?.title, "Kỹ sư dữ liệu");

  // Coming back and editing the title: the position step is locked, so only
  // the JD is sent, with the key of the step it continues.
  const resumed = await runQuickCreateFlow(
    { ...input, title: "Tên khác sau khi quay lại" },
    outcome.checkpoint,
    transport,
    ["position.read", "position.write"],
    undefined,
    undefined,
    keepStep,
  );
  assert.equal(resumed.ok, true);
  assert.equal(resumed.positionId, "pos-away");
  const positionCalls = calls.filter((call) => call.op === "createPosition");
  const jdCalls = calls.filter((call) => call.op === "createJd");
  assert.equal(positionCalls.length, 1, "the position is never sent again");
  assert.equal(jdCalls.length, 2);
  assert.equal(jdCalls[1].key, jdCalls[0].key);
  assert.equal(jdCalls[1].key, "away-3");

  // A step that finishes after the account changed is not kept for anyone.
  keepQuickPositionProgress(session, authority, "comp-1", null);
  const heldAgain = deferred();
  const late = runQuickCreateFlow(
    baseInput({ jdContent: "" }),
    createQuickCreateCheckpoint(makeKeyGenerator("late")),
    { ...transport, createPosition: () => heldAgain.promise },
    ["position.read", "position.write"],
    undefined,
    undefined,
    keepStep,
  );
  acceptIdentity(session, {
    user_id: "00000000-0000-4000-8000-000000000009",
    session_id: "00000000-0000-4000-8000-000000000010",
  });
  heldAgain.resolve({ id: "pos-late", revision: 1 });
  assert.equal((await late).ok, true);
  assert.equal(keptQuickPositionProgress(session, "comp-1"), null);
});

test("a run in flight is tracked for the same account and company until it settles, and the workspace waits for it", async () => {
  const permissions = ["position.read", "position.write"];
  const { session, access } = makeSessionAndAccess(permissions);
  const authority = staffAuthorityKey(session);
  keepQuickPositionProgress(session, authority, "comp-1", {
    checkpoint: createQuickCreateCheckpoint(makeKeyGenerator("inflight")),
    draft: keptDraft("JD đang gửi."),
  });
  const held = deferred();
  trackQuickPositionRun(session, authority, "comp-1", held.promise);
  assert.equal(pendingQuickPositionRun(session, "comp-1"), held.promise);
  assert.equal(pendingQuickPositionRun(session, "comp-2"), null);
  trackQuickPositionRun(session, "stale-authority", "comp-2", held.promise);
  assert.equal(pendingQuickPositionRun(session, "comp-2"), null);

  const render = (companyId) =>
    renderWithUi(
      React.createElement(PositionWorkspace, {
        session,
        access,
        companyId,
        archived: false,
        onOpenIntake: () => {},
      }),
    );
  const html = render("comp-1");
  assert.ok(html.includes("Lần tạo vị trí trước vẫn đang chờ máy chủ trả lời"));
  assert.equal(
    html.includes("Tiếp tục tạo vị trí"),
    false,
    "what was kept is not offered while the run may still change it",
  );
  const trigger = [
    ...html.matchAll(
      /<button\b([^>]*)>((?:(?!<\/button>)[\s\S])*)<\/button>/gu,
    ),
  ].find((match) => match[2] === "Tạo vị trí");
  assert.ok(trigger, "the create position trigger is rendered");
  assert.match(trigger[1], /aria-disabled="true"/u);
  assert.equal(
    render("comp-2").includes("vẫn đang chờ máy chủ trả lời"),
    false,
  );

  held.resolve(null);
  await held.promise;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pendingQuickPositionRun(session, "comp-1"), null);
  assert.equal(
    render("comp-1").includes("vẫn đang chờ máy chủ trả lời"),
    false,
  );

  // An account change drops a run still in flight.
  const again = deferred();
  trackQuickPositionRun(session, authority, "comp-1", again.promise);
  acceptIdentity(session, {
    user_id: "00000000-0000-4000-8000-000000000009",
    session_id: "00000000-0000-4000-8000-000000000010",
  });
  assert.equal(pendingQuickPositionRun(session, "comp-1"), null);
  acceptIdentity(session);
  assert.equal(pendingQuickPositionRun(session, "comp-1"), null);
});

test("a run that stopped away from its dialog leaves its reason for the workspace, until a new run or the dialog opens", async () => {
  const permissions = ["position.read", "position.write"];
  const { session, access } = makeSessionAndAccess(permissions);
  const authority = staffAuthorityKey(session);
  keepQuickPositionProgress(session, authority, "comp-1", {
    checkpoint: createQuickCreateCheckpoint(makeKeyGenerator("failed")),
    draft: keptDraft("JD đã gửi."),
  });
  keepQuickPositionFailure(
    session,
    authority,
    "comp-1",
    "Máy chủ tạm thời không phản hồi.",
  );
  keepQuickPositionFailure(session, "stale-authority", "comp-2", "Khác.");
  assert.equal(
    quickPositionFailure(session, "comp-1"),
    "Máy chủ tạm thời không phản hồi.",
  );
  assert.equal(quickPositionFailure(session, "comp-2"), null);

  const render = (companyId) =>
    renderWithUi(
      React.createElement(PositionWorkspace, {
        session,
        access,
        companyId,
        archived: false,
        onOpenIntake: () => {},
      }),
    );
  const html = render("comp-1");
  assert.ok(html.includes("Lần tạo vị trí trước chưa xong"));
  assert.ok(html.includes("Máy chủ tạm thời không phản hồi."));
  assert.ok(html.includes("Nội dung đã gửi vẫn được giữ."));
  assert.ok(html.includes("Thử lại tạo vị trí"));
  assert.equal(render("comp-2").includes("chưa xong"), false);

  // A new run replaces what the last one left.
  const held = deferred();
  trackQuickPositionRun(session, authority, "comp-1", held.promise);
  assert.equal(quickPositionFailure(session, "comp-1"), null);
  held.resolve(null);
  await held.promise;

  // An account change drops the reason with the rest of the progress.
  keepQuickPositionFailure(session, authority, "comp-1", "Lỗi cũ.");
  acceptIdentity(session, {
    user_id: "00000000-0000-4000-8000-000000000009",
    session_id: "00000000-0000-4000-8000-000000000010",
  });
  assert.equal(quickPositionFailure(session, "comp-1"), null);
  acceptIdentity(session);
  assert.equal(quickPositionFailure(session, "comp-1"), null);
});

test("pending step-4 source retries stay scoped to session/authority/position and Overview scope constant is exported", () => {
  assert.equal(OVERVIEW_QUICK_CREATE_SCOPE, "overview");
  assert.equal(
    C5_JD_USAGE_RIGHT,
    "Khách hàng cung cấp mô tả công việc này để tuyển dụng; dùng nội bộ để soạn tiêu chí và chấm hồ sơ.",
  );
  const { session } = makeSessionAndAccess(["position.read", "position.write"]);
  const authority = staffAuthorityKey(session);
  const retry = {
    message: QUICK_CREATE_SOURCE_ERROR,
    checkpoint: {
      ...createQuickCreateCheckpoint(makeKeyGenerator("s4")),
      companyId: "comp-1",
      positionId: "pos-1",
      positionRevision: 2,
      jdId: "jd-1",
      jdVersion: 1,
      jdSource: "Nội bộ",
      jdSaved: true,
    },
    input: baseInput(),
  };

  assert.equal(
    createdQuickPositionMessage({
      companyId: "comp-1",
      positionId: "pos-1",
      positionRevision: 2,
      title: "Kỹ sư Backend",
      hasJd: true,
      sourceSaved: false,
      sourceFailure: retry,
    }),
    QUICK_CREATE_SOURCE_INCOMPLETE_TITLE,
    "missing-source handoff message must state the incomplete source step",
  );

  keepPendingSourceRetry(session, authority, "comp-1", "pos-1", retry);
  assert.deepEqual(pendingSourceRetry(session, "comp-1", "pos-1"), retry);
  assert.equal(pendingSourceRetry(session, "comp-1", "pos-2"), null);
  assert.equal(pendingSourceRetry(session, "comp-2", "pos-1"), null);

  keepPendingSourceRetry(session, "stale-authority", "comp-1", "pos-2", retry);
  assert.equal(pendingSourceRetry(session, "comp-1", "pos-2"), null);

  // Account switch drops the stored step-4 retry.
  acceptIdentity(session, {
    user_id: "00000000-0000-4000-8000-000000000009",
    session_id: "00000000-0000-4000-8000-000000000010",
  });
  assert.equal(pendingSourceRetry(session, "comp-1", "pos-1"), null);
  acceptIdentity(session);
  assert.equal(pendingSourceRetry(session, "comp-1", "pos-1"), null);
});

test("vitri-8: jdUsageRight length and hidden control chars are rejected before step 1, and step-4 422 keeps the dialog open", async () => {
  const permissions = ["position.read", "position.write"];
  const emptyCheckpoint = createQuickCreateCheckpoint(makeKeyGenerator("v8c"));
  const tooLong = "a".repeat(DEFAULT_RUBRIC_TEXT_CHARACTERS + 1);
  const hiddenChar = "Chỉ dùng nội bộ\u200b";

  for (const jdUsageRight of [tooLong, hiddenChar]) {
    const issue = validateQuickCreateInput(
      baseInput({ jdUsageRight }),
      emptyCheckpoint,
      permissions,
    );
    assert.ok(issue);
    assert.equal(issue.step, "source");
    assert.equal(issue.field, "jdUsageRight");

    let calls = 0;
    const transport = {
      async createCompany() {
        calls += 1;
        return { id: "c", name: "n" };
      },
      async createPosition() {
        calls += 1;
        return { id: "p", revision: 1 };
      },
      async createJd() {
        calls += 1;
        return {
          jd: { id: "j", version: 1, source: null },
          position: { revision: 2 },
        };
      },
      async createSource() {
        calls += 1;
        return { source: { id: "s" }, position_revision: 3 };
      },
    };

    const outcome = await runQuickCreateFlow(
      baseInput({ jdUsageRight }),
      createQuickCreateCheckpoint(makeKeyGenerator("v8")),
      transport,
      permissions,
    );
    assert.equal(outcome.ok, false);
    assert.equal(outcome.step, "source");
    assert.equal(outcome.field, "jdUsageRight");
    assert.equal(calls, 0, "validation failure must happen before step 1");
  }

  // Tabs and newlines remain allowed; server-configured jdUsageRightMaxLength is honored.
  assert.equal(
    validateQuickCreateInput(
      baseInput({ jdUsageRight: "Dòng 1\n\tDòng 2" }),
      emptyCheckpoint,
      permissions,
    ),
    null,
  );
  const customLimitIssue = validateQuickCreateInput(
    baseInput({ jdUsageRight: "a".repeat(21) }),
    emptyCheckpoint,
    permissions,
    { jdUsageRightMaxLength: 20 },
  );
  assert.equal(customLimitIssue?.step, "source");
  assert.equal(customLimitIssue?.field, "jdUsageRight");

  // QuickPositionFormContent applies maxLength to the jdUsageRight input.
  const defaultHtml = renderWithUi(
    React.createElement(QuickPositionFormContent, baseFormProps()),
  );
  const defaultUsageInput = extractElementsByTag(defaultHtml, "input").find(
    (el) => el.attrs.id?.endsWith("-jd-usage-right"),
  );
  assert.ok(defaultUsageInput);
  assert.equal(
    defaultUsageInput.attrs.maxLength,
    String(DEFAULT_RUBRIC_TEXT_CHARACTERS),
  );
  const customHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({ constraints: { jdUsageRightMaxLength: 321 } }),
    ),
  );
  const customUsageInput = extractElementsByTag(customHtml, "input").find(
    (el) => el.attrs.id?.endsWith("-jd-usage-right"),
  );
  assert.equal(customUsageInput?.attrs.maxLength, "321");

  // Step-4 422 keeps the dialog open (returns null), whereas transient 503 hands off with sourceFailure.
  const step4Checkpoint = {
    ...createQuickCreateCheckpoint(makeKeyGenerator("s4")),
    companyId: "comp-1",
    companyName: "Công ty Mẫu Alpha",
    positionId: "pos-1",
    positionRevision: 2,
    jdId: "jd-1",
    jdVersion: 1,
    jdSource: "Nội bộ",
    jdSaved: true,
  };
  const step4Validation = await runQuickCreateFlow(
    baseInput(),
    step4Checkpoint,
    {
      async createCompany() {
        throw new Error("unexpected");
      },
      async createPosition() {
        throw new Error("unexpected");
      },
      async createJd() {
        throw new Error("unexpected");
      },
      async createSource() {
        throw new QuickCreateApiError("Quyền sử dụng JD không hợp lệ.", 422);
      },
    },
    permissions,
  );
  assert.equal(step4Validation.ok, false);
  assert.equal(step4Validation.step, "source");
  assert.equal(step4Validation.status, 422);
  assert.equal(
    quickCreateOutcomeToCreated(
      step4Validation,
      baseInput(),
      "Công ty Mẫu Alpha",
    ),
    null,
    "step-4 HTTP 422 must keep dialog open instead of closing into immutable sourceRetry",
  );

  const step4Transient = await runQuickCreateFlow(
    baseInput(),
    step4Checkpoint,
    {
      async createCompany() {
        throw new Error("unexpected");
      },
      async createPosition() {
        throw new Error("unexpected");
      },
      async createJd() {
        throw new Error("unexpected");
      },
      async createSource() {
        throw new QuickCreateApiError("Máy chủ tạm bận.", 503);
      },
    },
    permissions,
  );
  assert.equal(step4Transient.ok, false);
  assert.equal(step4Transient.step, "source");
  assert.equal(step4Transient.status, 503);
  const handedOff = quickCreateOutcomeToCreated(
    step4Transient,
    baseInput(),
    "Công ty Mẫu Alpha",
  );
  assert.ok(handedOff);
  assert.equal(handedOff.positionId, "pos-1");
  assert.equal(handedOff.sourceSaved, false);
  assert.ok(handedOff.sourceFailure);
  assert.equal(handedOff.sourceFailure.message, "Máy chủ tạm bận.");
});

test("2/vitri-7: PositionQuickProgressNotice and QuickPositionFormContent handle positionId && jdSaved && !sourceSaved accurately", () => {
  const step4Checkpoint = {
    ...createQuickCreateCheckpoint(makeKeyGenerator("v7s")),
    companyId: "comp-1",
    companyName: "Công ty Mẫu Alpha",
    positionId: "pos-1",
    positionRevision: 2,
    jdId: "jd-1",
    jdVersion: 1,
    jdSource: "Nội bộ",
    jdSaved: true,
    sourceSaved: false,
  };

  // 1. quickRunFailure !== null with jdSaved === true shows source-step copy & retry button (never advises not editing).
  const failedAwayHtml = renderWithUi(
    React.createElement(PositionQuickProgressNotice, {
      canQuickCreate: true,
      quickRunPending: false,
      quickRunFailure: "Quyền sử dụng JD vượt quá giới hạn.",
      checkpoint: step4Checkpoint,
      droppedQuickProgress: null,
      busy: false,
      uncertain: false,
      onOpenQuickCreate: () => {},
    }),
  );
  assert.ok(
    failedAwayHtml.includes(
      "Vị trí và mô tả công việc đã được lưu nhưng chưa ghi được nguồn.",
    ),
  );
  assert.ok(failedAwayHtml.includes("Thử lại ghi nguồn"));
  assert.equal(
    failedAwayHtml.includes("mô tả công việc chưa lưu"),
    false,
    "must not claim JD is unsaved when jdSaved is true",
  );
  assert.equal(
    failedAwayHtml.includes("sửa nội dung có thể tạo trùng"),
    false,
    "must not warn against editing jdUsageRight after step-4 failure",
  );

  // 2. Kept progress banner (quickRunFailure === null) with jdSaved === true shows source-step copy & continue button.
  const keptHtml = renderWithUi(
    React.createElement(PositionQuickProgressNotice, {
      canQuickCreate: true,
      quickRunPending: false,
      quickRunFailure: null,
      checkpoint: step4Checkpoint,
      droppedQuickProgress: null,
      busy: false,
      uncertain: false,
      onOpenQuickCreate: () => {},
    }),
  );
  assert.ok(
    keptHtml.includes(
      "Vị trí và mô tả công việc đã được lưu nhưng chưa ghi được nguồn.",
    ),
  );
  assert.ok(keptHtml.includes("Tiếp tục ghi nguồn"));
  assert.equal(keptHtml.includes("mô tả công việc chưa lưu"), false);

  // 3. QuickPositionFormContent shows 'Tiếp tục ghi nguồn' + kept notice when error cleared, and accurate close confirm.
  const formKeptHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        checkpoint: step4Checkpoint,
        error: null,
        closeConfirmVisible: true,
      }),
    ),
  );
  assert.ok(formKeptHtml.includes("Tiếp tục ghi nguồn"));
  assert.ok(
    formKeptHtml.includes("Đang giữ tiến trình ghi nguồn cho vị trí đã tạo"),
  );
  assert.ok(
    formKeptHtml.includes(
      "Vị trí và mô tả công việc đã được lưu nhưng chưa ghi được nguồn.",
    ),
  );
  assert.equal(formKeptHtml.includes("mô tả công việc chưa lưu"), false);

  const formErrHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        checkpoint: step4Checkpoint,
        error: { step: "source", message: "Quyền sử dụng JD vượt giới hạn." },
      }),
    ),
  );
  assert.ok(formErrHtml.includes("Thử lại ghi nguồn"));
  assert.ok(formErrHtml.includes(QUICK_CREATE_SOURCE_INCOMPLETE_TITLE));
});

test("2r2/10: QuickPositionFormContent and QuickPositionFeedbackNotices have no dead sourceStale branch", () => {
  const step4Checkpoint = {
    ...createQuickCreateCheckpoint(makeKeyGenerator("r2-10")),
    companyId: "comp-1",
    companyName: "Công ty Mẫu Alpha",
    positionId: "pos-1",
    positionRevision: 2,
    jdId: "jd-1",
    jdVersion: 1,
    jdSource: "Nội bộ",
    jdSaved: true,
    sourceSaved: false,
  };
  const submitOf = (html) =>
    extractElementsByTag(html, "button").find(
      (el) => el.attrs.type === "submit",
    );

  const html = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        checkpoint: step4Checkpoint,
        error: {
          step: "source",
          message: "Quyền sử dụng JD không hợp lệ.",
          stale: true,
        },
      }),
    ),
  );
  assert.notEqual(
    submitOf(html)?.attrs["aria-disabled"],
    "true",
    "step-4 source errors stay retryable in the dialog without a dead sourceStale disable",
  );
  assert.equal(
    html.includes("thử lại cũng không ghi được nguồn"),
    false,
    "dead sourceStale copy must be removed",
  );
  assert.ok(html.includes("Kiểm tra lại quyền sử dụng JD"));

  // Without jdSaved, field-less step=source cannot happen; no generic fallback block renders.
  const noJdHtml = renderWithUi(
    React.createElement(
      QuickPositionFormContent,
      baseFormProps({
        checkpoint: createQuickCreateCheckpoint(makeKeyGenerator("r2-10b")),
        error: { step: "source", message: "Lỗi nguồn không chạm tới." },
      }),
    ),
  );
  assert.equal(noJdHtml.includes("Lỗi nguồn không chạm tới."), false);
});

test("final/11: PositionDeferredQuickNotice and statusNoticeKind render incomplete step-4 messages with kind='info', not green kind='success'", () => {
  assert.equal(statusNoticeKind(QUICK_CREATE_SOURCE_INCOMPLETE_TITLE), "info");
  assert.equal(
    statusNoticeKind(
      `${QUICK_CREATE_SOURCE_INCOMPLETE_TITLE}. Vị trí thuộc công ty Mẫu.`,
    ),
    "info",
  );
  assert.equal(
    statusNoticeKind("Đã tạo vị trí, duyệt mô tả công việc và ghi làm nguồn."),
    "success",
  );

  const incompleteHtml = renderWithUi(
    React.createElement(PositionDeferredQuickNotice, {
      notice: {
        message: QUICK_CREATE_SOURCE_INCOMPLETE_TITLE,
        positionId: "pos-1",
      },
      uncertain: false,
      selectionLocked: false,
      onOpen: () => {},
    }),
  );
  assert.ok(incompleteHtml.includes(QUICK_CREATE_SOURCE_INCOMPLETE_TITLE));
  assert.equal(
    incompleteHtml.includes("text-success"),
    false,
    "incomplete step-4 deferred notice must not show green success styling",
  );
  assert.equal(
    incompleteHtml.includes("circle-check"),
    false,
    "incomplete step-4 deferred notice must not show the green checkmark icon",
  );

  const completeHtml = renderWithUi(
    React.createElement(PositionDeferredQuickNotice, {
      notice: {
        message: "Đã tạo vị trí, duyệt mô tả công việc và ghi làm nguồn.",
        positionId: "pos-1",
      },
      uncertain: false,
      selectionLocked: false,
      onOpen: () => {},
    }),
  );
  assert.ok(completeHtml.includes("text-success"));
});
