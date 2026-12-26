// Behavioral UI tests for AllPositionsPage, IntakePositionDialog,
// CandidateWorkspace "Nạp CV" flow, and shared CompanyPositionFields / CreateApplicationDialog.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

const TEST_CONFIG = {
  profile: "test",
  realm_key: "synthetic-all-positions-intake",
  execution_mode: "standalone",
  api_origin: "http://127.0.0.1:1",
  request_timeout_ms: 1000,
  company_ui: { session_recheck_ms: 45_000 },
  document_upload: { progress_interval_ms: 1000 },
  screening: { board_poll_ms: 5000, ai_queue_order: "arrival" },
};
globalThis.__CLIENT_CONFIGURATION__ = TEST_CONFIG;

const { MemorySessionState } = loadTsxModule(
  "packages/api-client/src/session.ts",
);
const { AllPositionsPage } = loadTsxModule(
  "apps/desktop/src/positions/all-positions.tsx",
);
const { IntakePositionDialog } = loadTsxModule(
  "apps/desktop/src/screening/intake-position-dialog.tsx",
);
const { CandidateWorkspace } = loadTsxModule(
  "apps/desktop/src/candidates/workspace.tsx",
);
const { CreateApplicationDialog } = loadTsxModule(
  "apps/desktop/src/applications/create-dialog.tsx",
);
const { PositionsSection } = loadTsxModule(
  "apps/desktop/src/shell-workspace-routes.tsx",
);
const { focusScreenHeading } = loadTsxModule("apps/desktop/src/focus.ts");

const noop = () => {};

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function findIn(node, pred) {
  if (!node || typeof node !== "object") return null;
  if (pred(node)) return node;
  for (const child of node.children ?? []) {
    const hit = findIn(child, pred);
    if (hit) return hit;
  }
  return null;
}

const defaultGet = async () => ({
  response: { ok: false, status: 404 },
  error: {},
});

function makeSessionAndAccess(permissions, getHandler = defaultGet) {
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "recruiter.anh",
    display_name: "Nguyễn Minh Anh",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
  };
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: TEST_CONFIG.realm_key,
    mode: "standalone",
    origin: TEST_CONFIG.api_origin,
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), { token: "synthetic-token", identity });
  session.client = () => ({
    GET: (apiPath, options) => getHandler(apiPath, options),
  });
  const accessSnapshot = {
    identity,
    permissions,
    staff_access_version: 1,
  };
  return { session, identity, accessSnapshot };
}

function samplePosition(overrides = {}) {
  const { readiness, ...rest } = overrides;
  return {
    id: "pos-1",
    company_id: "comp-1",
    company_name: "Công ty Phương Đông",
    company_archived_at: null,
    title: "Kỹ sư Backend",
    revision: 2,
    archived_at: null,
    current_jd_id: "jd-1",
    readiness: {
      authored_requirements: "approved",
      rubric_id: "rub-1",
      recommendation_policy_id: "pol-1",
      rating_contract: "ordinal-1-5-unknown-v1",
      rubric_binding: "defined_unqualified",
      ai_execution: "unavailable",
      total_out_of_5: null,
      ...readiness,
    },
    ...rest,
  };
}

function positionsPage(items, nextAfter = null) {
  return {
    items,
    next_after: nextAfter,
    limit: 25,
    constraints: { search_characters: 120 },
  };
}

function sampleCompany(overrides = {}) {
  return {
    id: "comp-1",
    name: "Công ty Phương Đông",
    office_location: "TP. Hồ Chí Minh",
    contact_email: "hr@phuongdong.example",
    contact_phone: "0281234567",
    recruiter_owner_id: "owner-1",
    revision: 1,
    archived_at: null,
    ...overrides,
  };
}

function companiesPage(items, nextAfter = null) {
  return {
    items,
    next_after: nextAfter,
    limit: 50,
    constraints: {
      name_characters: 200,
      location_characters: 200,
      email_characters: 160,
      phone_characters: 40,
      search_characters: 120,
      max_page_size: 50,
    },
  };
}

const POLICY_KINDS = ["source", "consent", "retention", "erasure", "resource"];

function sampleMetadata() {
  return {
    next_after: null,
    source_kinds: ["staff_entry", "candidate_provided", "referral"],
    constraints: {
      name_characters: 120,
      email_characters: 160,
      phone_characters: 40,
      source_characters: 500,
      reason_characters: 500,
      search_characters: 120,
      max_page_size: 50,
    },
    policies: POLICY_KINDS.map((kind) => ({
      id: `pol-${kind}`,
      kind,
      version: "v1",
      description: `Chính sách ${kind}`,
      owner_role: "agency-admin",
      expires_at: "2027-12-31T00:00:00+07:00",
      source_kinds: ["staff_entry", "candidate_provided", "referral"],
    })),
  };
}

function makeCandidateClient(metadata) {
  const unexpected = async () => {
    throw new Error("unexpected candidate client call");
  };
  return {
    metadata: async () => metadata,
    list: async () => ({
      constraints: metadata.constraints,
      items: [],
      next_after: null,
      limit: 10,
    }),
    get: unexpected,
    history: unexpected,
    duplicates: unexpected,
    create: unexpected,
    edit: unexpected,
    archive: unexpected,
    restore: unexpected,
    withdraw: unexpected,
  };
}

function makeDesktopAccess(session, identity) {
  const snapshot = Object.freeze({
    state: "active",
    message: "",
    pending: false,
    identity,
  });
  return {
    configuration: TEST_CONFIG,
    session,
    policiesPending: false,
    snapshot: () => snapshot,
    subscribe: () => noop,
    initialize: async () => {},
    logout: async () => {},
    recheck: async () => true,
    ensureDefaultPolicies: async () => true,
  };
}

test("AllPositionsPage loads GET /staff/v1/positions, renders readiness badges, opens exact position, and omits Thêm công ty", async () => {
  const readyPos = samplePosition({
    id: "pos-ready",
    company_id: "comp-1",
    company_name: "Công ty An Bình",
    title: "Kỹ sư Backend",
    readiness: { authored_requirements: "approved", rubric_id: "rub-1" },
  });
  const unreadyPos = samplePosition({
    id: "pos-unready",
    company_id: "comp-2",
    company_name: "Công ty Minh Quang",
    title: "Chuyên viên QA",
    readiness: { authored_requirements: "approved", rubric_id: null },
  });
  const requests = [];
  const openedPositions = [];
  const { session, accessSnapshot } = makeSessionAndAccess(
    ["position.read", "position.write"],
    async (apiPath, options) => {
      requests.push({ apiPath, query: options?.params?.query });
      if (apiPath === "/staff/v1/positions") {
        return {
          response: { ok: true, status: 200 },
          data: positionsPage([readyPos, unreadyPos]),
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  );

  const view = mount(AllPositionsPage, {
    session,
    accessSnapshot,
    accessState: "ready",
    accessErrorMessage: "",
    blocked: false,
    onAccessRecheck: async () => true,
    onOpenPosition: (companyId, positionId) => {
      openedPositions.push({ companyId, positionId });
    },
    onOpenCompany: noop,
  });
  try {
    await view.waitFor(
      () =>
        view.text().includes("Kỹ sư Backend") &&
        view.text().includes("Chuyên viên QA"),
    );

    assert.equal(requests.length, 1);
    assert.equal(requests[0].apiPath, "/staff/v1/positions");
    assert.equal(requests[0].query.include_archived, false);

    const text = view.text();
    assert.ok(text.includes("Kỹ sư Backend"));
    assert.ok(text.includes("Chuyên viên QA"));
    assert.ok(text.includes("Công ty An Bình"));
    assert.ok(text.includes("Công ty Minh Quang"));
    assert.ok(text.includes("Nhận được CV"));
    assert.ok(text.includes("Chưa nhận được CV"));
    assert.equal(text.includes("Thêm công ty"), false);

    const titleBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Kỹ sư Backend",
    );
    assert.ok(titleBtn);
    titleBtn.props.onClick({ stopPropagation() {} });
    assert.deepEqual(openedPositions, [
      { companyId: "comp-1", positionId: "pos-ready" },
    ]);

    const qaRow = view.find(
      (n) => n.type === "tr" && n.text().includes("Chuyên viên QA"),
    );
    assert.ok(qaRow);
    qaRow.props.onClick({});
    assert.deepEqual(openedPositions, [
      { companyId: "comp-1", positionId: "pos-ready" },
      { companyId: "comp-2", positionId: "pos-unready" },
    ]);
  } finally {
    view.unmount();
    session.clear();
  }
});

test("AllPositionsPage supports search q, empty search clear, and cursor pagination", async () => {
  const page1Item = samplePosition({
    id: "pos-p1",
    company_id: "comp-1",
    company_name: "Công ty An Bình",
    title: "Kỹ sư Hệ thống",
  });
  const page2Item = samplePosition({
    id: "pos-p2",
    company_id: "comp-2",
    company_name: "Công ty Minh Quang",
    title: "Chuyên viên Dữ liệu",
  });
  const queries = [];
  const { session, accessSnapshot } = makeSessionAndAccess(
    ["position.read"],
    async (apiPath, options) => {
      if (apiPath === "/staff/v1/positions") {
        const query = options?.params?.query ?? {};
        queries.push(query);
        if (query.q === "Kế toán") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([], null),
          };
        }
        if (query.after === "cur-2") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([page2Item], null),
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: positionsPage([page1Item], "cur-2"),
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  );

  const view = mount(AllPositionsPage, {
    session,
    accessSnapshot,
    accessState: "ready",
    accessErrorMessage: "",
    blocked: false,
    onAccessRecheck: async () => true,
    onOpenPosition: noop,
    onOpenCompany: noop,
  });
  try {
    const prevBtn = () =>
      view.find(
        (n) => n.type === "button" && n.text().trim() === "Trang trước",
      );
    const nextBtn = () =>
      view.find((n) => n.type === "button" && n.text().trim() === "Trang tiếp");
    const searchInput = () =>
      view.find((n) => n.type === "input" && n.props.type === "search");
    const searchForm = () =>
      view.find(
        (n) =>
          n.type === "form" &&
          n.props["aria-label"] === "Tìm vị trí tuyển dụng",
      );

    await view.waitFor(
      () =>
        view.text().includes("Kỹ sư Hệ thống") &&
        nextBtn()?.props.disabled === false,
    );
    assert.equal(prevBtn().props.disabled, true);
    assert.equal(nextBtn().props.disabled, false);

    nextBtn().props.onClick();
    await view.waitFor(
      () =>
        view.text().includes("Chuyên viên Dữ liệu") &&
        prevBtn()?.props.disabled === false,
    );
    assert.equal(queries.at(-1).after, "cur-2");
    assert.equal(prevBtn().props.disabled, false);
    assert.equal(nextBtn().props.disabled, true);

    prevBtn().props.onClick();
    await view.waitFor(
      () =>
        view.text().includes("Kỹ sư Hệ thống") &&
        prevBtn()?.props.disabled === true,
    );
    assert.equal("after" in queries.at(-1), false);
    assert.equal(prevBtn().props.disabled, true);
    assert.equal(nextBtn().props.disabled, false);

    searchInput().props.onChange({ target: { value: "Kế toán" } });
    await view.flush();
    searchForm().props.onSubmit({ preventDefault() {} });
    await view.waitFor(() =>
      view.text().includes("Không tìm thấy vị trí phù hợp."),
    );
    assert.equal(queries.at(-1).q, "Kế toán");
    assert.equal("after" in queries.at(-1), false);

    const clearBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Xóa từ khóa",
    );
    assert.ok(clearBtn);
    clearBtn.props.onClick();
    await view.waitFor(() => view.text().includes("Kỹ sư Hệ thống"));
    assert.equal(searchInput().props.value, "");
    assert.equal("q" in queries.at(-1), false);
    assert.equal("after" in queries.at(-1), false);
  } finally {
    view.unmount();
    session.clear();
  }
});

test("AllPositionsPage covers empty state, permission gates, quick-create launcher, 503 retry, and stale response discard", async () => {
  // 1) Empty unfiltered list + quick-create launcher with position.write.
  {
    const { session, accessSnapshot } = makeSessionAndAccess(
      ["position.read", "position.write"],
      async (apiPath) => {
        if (apiPath === "/staff/v1/positions") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([], null),
          };
        }
        if (apiPath === "/staff/v1/companies") {
          return {
            response: { ok: true, status: 200 },
            data: companiesPage([sampleCompany()]),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const view = mount(AllPositionsPage, {
      session,
      accessSnapshot,
      accessState: "ready",
      accessErrorMessage: "",
      blocked: false,
      onAccessRecheck: async () => true,
      onOpenPosition: noop,
      onOpenCompany: noop,
    });
    try {
      await view.waitFor(() =>
        view
          .text()
          .includes(
            "Chưa có vị trí nào đang hoạt động. Bấm Tạo vị trí để bắt đầu.",
          ),
      );
      const createBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Tạo vị trí",
      );
      assert.ok(createBtn);
      createBtn.props.onClick();
      await view.waitFor(() => {
        const dialog = view.find((n) => n.props.role === "dialog");
        return (
          dialog !== null &&
          findIn(
            dialog,
            (n) => n.type === "h2" && n.text().trim() === "Tạo vị trí",
          ) !== null
        );
      });
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // 2) Missing position.read: shows denied state, omits Tạo vị trí, makes zero requests.
  {
    let positionCalls = 0;
    const { session, accessSnapshot } = makeSessionAndAccess(
      ["candidate.read"],
      async (apiPath) => {
        if (apiPath === "/staff/v1/positions") positionCalls += 1;
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const view = mount(AllPositionsPage, {
      session,
      accessSnapshot,
      accessState: "ready",
      accessErrorMessage: "",
      blocked: false,
      onAccessRecheck: async () => true,
      onOpenPosition: noop,
      onOpenCompany: noop,
    });
    try {
      await view.flush();
      await view.flush();
      assert.ok(view.text().includes("Chưa có quyền xem vị trí tuyển dụng"));
      assert.equal(
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Tạo vị trí",
        ),
        null,
      );
      assert.equal(positionCalls, 0);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // 3) Read-only (position.read without position.write): shows list without Tạo vị trí.
  {
    const { session, accessSnapshot } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath) => {
        if (apiPath === "/staff/v1/positions") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([
              samplePosition({ id: "pos-ro", title: "Kỹ sư DevOps" }),
            ]),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const view = mount(AllPositionsPage, {
      session,
      accessSnapshot,
      accessState: "ready",
      accessErrorMessage: "",
      blocked: false,
      onAccessRecheck: async () => true,
      onOpenPosition: noop,
      onOpenCompany: noop,
    });
    try {
      await view.waitFor(() => view.text().includes("Kỹ sư DevOps"));
      assert.equal(
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Tạo vị trí",
        ),
        null,
      );
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // 3b) Read-only empty list omits the "Bấm Tạo vị trí để bắt đầu." prompt.
  {
    const { session, accessSnapshot } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath) => {
        if (apiPath === "/staff/v1/positions") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([], null),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const view = mount(AllPositionsPage, {
      session,
      accessSnapshot,
      accessState: "ready",
      accessErrorMessage: "",
      blocked: false,
      onAccessRecheck: async () => true,
      onOpenPosition: noop,
      onOpenCompany: noop,
    });
    try {
      await view.waitFor(() =>
        view.text().includes("Chưa có vị trí nào đang hoạt động."),
      );
      assert.equal(view.text().includes("Bấm Tạo vị trí để bắt đầu."), false);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // 4) 503 error notice + Thử lại recovers cleanly.
  {
    let attempts = 0;
    const { session, accessSnapshot } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath) => {
        if (apiPath === "/staff/v1/positions") {
          attempts += 1;
          if (attempts === 1) {
            return {
              response: { ok: false, status: 503 },
              error: {
                code: "DATABASE_UNAVAILABLE",
                message: "Dịch vụ tạm thời bận.",
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([
              samplePosition({
                id: "pos-recovered",
                title: "Chuyên viên Sản phẩm",
              }),
            ]),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const view = mount(AllPositionsPage, {
      session,
      accessSnapshot,
      accessState: "ready",
      accessErrorMessage: "",
      blocked: false,
      onAccessRecheck: async () => true,
      onOpenPosition: noop,
      onOpenCompany: noop,
    });
    try {
      await view.waitFor(() => view.text().includes("Dịch vụ tạm thời bận."));
      const retryBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Thử lại",
      );
      assert.ok(retryBtn);
      retryBtn.props.onClick();
      await view.waitFor(
        () =>
          view.text().includes("Chuyên viên Sản phẩm") &&
          !view.text().includes("Dịch vụ tạm thời bận."),
      );
      assert.equal(attempts, 2);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // 5) Stale response discard: slow first request resolving after search result is ignored.
  {
    const firstReq = deferred();
    const secondReq = deferred();
    const calls = [];
    const { session, accessSnapshot } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath, options) => {
        if (apiPath === "/staff/v1/positions") {
          const query = options?.params?.query ?? {};
          calls.push(query);
          if (calls.length === 1) {
            return firstReq.promise;
          }
          return secondReq.promise;
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const view = mount(AllPositionsPage, {
      session,
      accessSnapshot,
      accessState: "ready",
      accessErrorMessage: "",
      blocked: false,
      onAccessRecheck: async () => true,
      onOpenPosition: noop,
      onOpenCompany: noop,
    });
    try {
      await view.waitFor(() => calls.length === 1);
      const searchInput = view.find(
        (n) => n.type === "input" && n.props.type === "search",
      );
      const searchForm = view.find(
        (n) =>
          n.type === "form" &&
          n.props["aria-label"] === "Tìm vị trí tuyển dụng",
      );
      searchInput.props.onChange({ target: { value: "Frontend" } });
      await view.flush();
      searchForm.props.onSubmit({ preventDefault() {} });
      await view.waitFor(() => calls.length === 2);
      assert.equal(calls[1].q, "Frontend");

      secondReq.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([
          samplePosition({ id: "pos-fe", title: "Kỹ sư Frontend" }),
        ]),
      });
      await view.waitFor(() => view.text().includes("Kỹ sư Frontend"));

      firstReq.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([
          samplePosition({ id: "pos-stale", title: "Vị trí Cũ Phải Bỏ Qua" }),
        ]),
      });
      await view.flush();
      await view.flush();

      assert.ok(view.text().includes("Kỹ sư Frontend"));
      assert.equal(view.text().includes("Vị trí Cũ Phải Bỏ Qua"), false);
    } finally {
      firstReq.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([]),
      });
      secondReq.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([]),
      });
      view.unmount();
      session.clear();
    }
  }
});

test("AllPositionsPage Gồm vị trí đã lưu trữ filter resets to page 1 and distinguishes archived companies", async () => {
  const activePage1 = samplePosition({
    id: "pos-a1",
    title: "Kỹ sư Hệ thống",
  });
  const activePage2 = samplePosition({
    id: "pos-a2",
    title: "Kỹ sư Dữ liệu",
  });
  const archivedPos = samplePosition({
    id: "pos-arch",
    title: "Vị trí Đã Lưu Trữ",
    archived_at: "2026-12-01T00:00:00Z",
    company_archived_at: null,
  });
  const archivedCompanyPos = samplePosition({
    id: "pos-comp-arch",
    title: "Vị trí Công Ty Đã Lưu Trữ",
    archived_at: null,
    company_archived_at: "2026-12-01T00:00:00Z",
    readiness: { authored_requirements: "approved", rubric_id: "rub-1" },
  });
  const queries = [];
  const { session, accessSnapshot } = makeSessionAndAccess(
    ["position.read"],
    async (apiPath, options) => {
      if (apiPath === "/staff/v1/positions") {
        const query = options?.params?.query ?? {};
        queries.push(query);
        if (query.include_archived) {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([archivedPos, archivedCompanyPos], null),
          };
        }
        if (query.after === "cur-2") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([activePage2], null),
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: positionsPage([activePage1], "cur-2"),
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  );
  const view = mount(AllPositionsPage, {
    session,
    accessSnapshot,
    accessState: "ready",
    accessErrorMessage: "",
    blocked: false,
    onAccessRecheck: async () => true,
    onOpenPosition: noop,
    onOpenCompany: noop,
  });
  try {
    const nextBtn = () =>
      view.find((n) => n.type === "button" && n.text().trim() === "Trang tiếp");
    const archivedCheckbox = () =>
      view.find((n) => n.props.role === "checkbox");

    await view.waitFor(
      () =>
        view.text().includes("Kỹ sư Hệ thống") &&
        nextBtn()?.props.disabled === false,
    );
    assert.equal(archivedCheckbox().props["aria-checked"], false);

    nextBtn().props.onClick();
    await view.waitFor(() => view.text().includes("Kỹ sư Dữ liệu"));
    assert.equal(queries.at(-1).after, "cur-2");
    assert.equal(queries.at(-1).include_archived, false);

    archivedCheckbox().props.onClick();
    await view.waitFor(
      () =>
        view.text().includes("Vị trí Đã Lưu Trữ") &&
        view.text().includes("Vị trí Công Ty Đã Lưu Trữ"),
    );
    assert.equal(archivedCheckbox().props["aria-checked"], true);
    assert.equal(queries.at(-1).include_archived, true);
    assert.equal("after" in queries.at(-1), false);
    assert.ok(view.text().includes("Đã lưu trữ"));
    assert.ok(view.text().includes("Công ty đã lưu trữ"));
    assert.equal(view.text().includes("Nhận được CV"), false);
  } finally {
    view.unmount();
    session.clear();
  }
});

test("IntakePositionDialog keeps unready positions focusable with aria-disabled and reason, and preselects only on an unfiltered single page with 1 ready position", async () => {
  // Case A: 1 ready + 1 missing JD + 1 missing rubric, next_after: null.
  {
    const readyPos = samplePosition({
      id: "pos-ready",
      title: "Kỹ sư Backend",
      company_name: "Công ty An Bình",
      readiness: { authored_requirements: "approved", rubric_id: "rub-1" },
    });
    const noJdPos = samplePosition({
      id: "pos-no-jd",
      title: "Kỹ sư Mobile",
      company_name: "Công ty An Bình",
      readiness: { authored_requirements: "draft", rubric_id: null },
    });
    const noRubricPos = samplePosition({
      id: "pos-no-rubric",
      title: "Chuyên viên QA",
      company_name: "Công ty Minh Quang",
      readiness: { authored_requirements: "approved", rubric_id: null },
    });
    const selected = [];
    const { session } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath) => {
        if (apiPath === "/staff/v1/positions") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([readyPos, noJdPos, noRubricPos], null),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );

    const view = mount(IntakePositionDialog, {
      session,
      onClose: noop,
      onSelect: (pos) => {
        selected.push(pos);
      },
      onOpenPositions: noop,
    });
    try {
      await view.waitFor(
        () => view.findAll((n) => n.props.role === "radio").length === 3,
      );
      const radios = view.findAll((n) => n.props.role === "radio");
      const readyRadio = radios.find((n) => n.text().includes("Kỹ sư Backend"));
      const noJdRadio = radios.find((n) => n.text().includes("Kỹ sư Mobile"));
      const noRubricRadio = radios.find((n) =>
        n.text().includes("Chuyên viên QA"),
      );
      const continueBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Tiếp tục",
      );

      assert.ok(readyRadio);
      assert.ok(noJdRadio);
      assert.ok(noRubricRadio);
      assert.ok(continueBtn);

      assert.equal(noJdRadio.props.disabled, false);
      assert.equal(noJdRadio.props["aria-disabled"], true);
      assert.equal(noJdRadio.props["aria-checked"], false);
      const noJdReason = globalThis.document.getElementById(
        noJdRadio.props["aria-describedby"],
      );
      assert.ok(noJdReason && noJdReason.text().includes("Mô tả"));

      assert.equal(noRubricRadio.props.disabled, false);
      assert.equal(noRubricRadio.props["aria-disabled"], true);
      assert.equal(noRubricRadio.props["aria-checked"], false);
      const noRubricReason = globalThis.document.getElementById(
        noRubricRadio.props["aria-describedby"],
      );
      assert.ok(noRubricReason && noRubricReason.text().includes("Tiêu chí"));

      assert.equal(readyRadio.props.disabled, false);
      assert.equal(readyRadio.props["aria-disabled"], undefined);
      assert.equal(readyRadio.props["aria-checked"], true);
      assert.equal(continueBtn.props.disabled, false);
      assert.deepEqual(selected, []);

      noJdRadio.props.onClick();
      await view.flush();
      assert.equal(noJdRadio.props["aria-checked"], false);
      assert.equal(readyRadio.props["aria-checked"], true);

      continueBtn.props.onClick();
      assert.deepEqual(selected, [{ id: "pos-ready", title: "Kỹ sư Backend" }]);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Case B: 2 ready positions, next_after: null -> neither preselected.
  {
    const ready1 = samplePosition({ id: "pos-1", title: "Kỹ sư Backend" });
    const ready2 = samplePosition({ id: "pos-2", title: "Kỹ sư Frontend" });
    const selected = [];
    const { session } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath) => {
        if (apiPath === "/staff/v1/positions") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([ready1, ready2], null),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );

    const view = mount(IntakePositionDialog, {
      session,
      onClose: noop,
      onSelect: (pos) => {
        selected.push(pos);
      },
      onOpenPositions: noop,
    });
    try {
      await view.waitFor(
        () => view.findAll((n) => n.props.role === "radio").length === 2,
      );
      const radios = () => view.findAll((n) => n.props.role === "radio");
      const continueBtn = () =>
        view.find((n) => n.type === "button" && n.text().trim() === "Tiếp tục");

      assert.equal(radios()[0].props["aria-checked"], false);
      assert.equal(radios()[1].props["aria-checked"], false);
      assert.equal(continueBtn().props.disabled, true);

      radios()[1].props.onClick();
      await view.flush();

      assert.equal(radios()[0].props["aria-checked"], false);
      assert.equal(radios()[1].props["aria-checked"], true);
      assert.equal(continueBtn().props.disabled, false);

      continueBtn().props.onClick();
      assert.deepEqual(selected, [{ id: "pos-2", title: "Kỹ sư Frontend" }]);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Case C: 1 ready position with next_after: "page-2" -> not preselected, pagination works.
  {
    const page1Pos = samplePosition({ id: "pos-p1", title: "Kỹ sư Backend" });
    const page2Pos = samplePosition({
      id: "pos-p2",
      title: "Chuyên viên Dữ liệu",
    });
    const queries = [];
    const { session } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath, options) => {
        if (apiPath === "/staff/v1/positions") {
          const query = options?.params?.query ?? {};
          queries.push(query);
          if (query.after === "page-2") {
            return {
              response: { ok: true, status: 200 },
              data: positionsPage([page2Pos], null),
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([page1Pos], "page-2"),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );

    const view = mount(IntakePositionDialog, {
      session,
      onClose: noop,
      onSelect: noop,
      onOpenPositions: noop,
    });
    try {
      const prevBtn = () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Trang trước",
        );
      const nextBtn = () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Trang tiếp",
        );
      const continueBtn = () =>
        view.find((n) => n.type === "button" && n.text().trim() === "Tiếp tục");

      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.props.role === "radio" && n.text().includes("Kỹ sư Backend"),
          ) !== null && nextBtn()?.props.disabled === false,
      );
      const firstRadio = view.find((n) => n.props.role === "radio");
      assert.equal(firstRadio.props["aria-checked"], false);
      assert.equal(continueBtn().props.disabled, true);
      assert.equal(prevBtn().props.disabled, true);
      assert.equal(nextBtn().props.disabled, false);

      nextBtn().props.onClick();
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.props.role === "radio" &&
              n.text().includes("Chuyên viên Dữ liệu"),
          ) !== null && prevBtn()?.props.disabled === false,
      );
      assert.equal(queries.at(-1).after, "page-2");
      assert.equal(
        view.find((n) => n.props.role === "radio").props["aria-checked"],
        false,
      );
      assert.equal(continueBtn().props.disabled, true);
      assert.equal(prevBtn().props.disabled, false);
      assert.equal(nextBtn().props.disabled, true);

      prevBtn().props.onClick();
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.props.role === "radio" && n.text().includes("Kỹ sư Backend"),
          ) !== null && prevBtn()?.props.disabled === true,
      );
      assert.equal("after" in queries.at(-1), false);
      assert.equal(prevBtn().props.disabled, true);
      assert.equal(nextBtn().props.disabled, false);
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("IntakePositionDialog empty and no-ready-positions states show notice and Mở vị trí tuyển dụng action", async () => {
  // (a) 0 positions total.
  {
    let openedPositions = 0;
    const { session } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath) => {
        if (apiPath === "/staff/v1/positions") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([], null),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const view = mount(IntakePositionDialog, {
      session,
      onClose: noop,
      onSelect: noop,
      onOpenPositions: () => {
        openedPositions += 1;
      },
    });
    try {
      await view.waitFor(() =>
        view.text().includes("Chưa có vị trí nào nhận được CV."),
      );
      const continueBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Tiếp tục",
      );
      assert.equal(continueBtn.props.disabled, true);

      const openPositionsBtn = view.find(
        (n) =>
          n.type === "button" && n.text().trim() === "Mở vị trí tuyển dụng",
      );
      assert.ok(openPositionsBtn);
      openPositionsBtn.props.onClick();
      assert.equal(openedPositions, 1);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // (b) 1 unready position (next_after: null): notice shows AND unready position + reason still render.
  {
    let openedPositions = 0;
    const unreadyPos = samplePosition({
      id: "pos-unready",
      title: "Chuyên viên QA",
      readiness: { authored_requirements: "approved", rubric_id: null },
    });
    const { session } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath) => {
        if (apiPath === "/staff/v1/positions") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([unreadyPos], null),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const view = mount(IntakePositionDialog, {
      session,
      onClose: noop,
      onSelect: noop,
      onOpenPositions: () => {
        openedPositions += 1;
      },
    });
    try {
      await view.waitFor(() =>
        view.text().includes("Chưa có vị trí nào nhận được CV."),
      );
      const unreadyRadio = view.find(
        (n) => n.props.role === "radio" && n.text().includes("Chuyên viên QA"),
      );
      assert.ok(unreadyRadio);
      assert.equal(unreadyRadio.props.disabled, false);
      assert.equal(unreadyRadio.props["aria-disabled"], true);
      const reasonEl = globalThis.document.getElementById(
        unreadyRadio.props["aria-describedby"],
      );
      assert.ok(reasonEl && reasonEl.text().includes("Tiêu chí"));

      unreadyRadio.props.onClick();
      await view.flush();
      assert.equal(unreadyRadio.props["aria-checked"], false);

      const continueBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Tiếp tục",
      );
      assert.equal(continueBtn.props.disabled, true);

      const openPositionsBtn = view.find(
        (n) =>
          n.type === "button" && n.text().trim() === "Mở vị trí tuyển dụng",
      );
      assert.ok(openPositionsBtn);
      openPositionsBtn.props.onClick();
      assert.equal(openedPositions, 1);
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("IntakePositionDialog supports single Tab stop, arrow navigation across unready positions, archived-company guard, and shared error clearing", async () => {
  // Part 1: keyboard roving focus across ready + unready + archived-company options.
  {
    const ready1 = samplePosition({ id: "pos-1", title: "Kỹ sư Backend" });
    const noRubric = samplePosition({
      id: "pos-2",
      title: "Chuyên viên QA",
      readiness: { authored_requirements: "approved", rubric_id: null },
    });
    const archivedComp = samplePosition({
      id: "pos-3",
      title: "Kỹ sư Bảo mật",
      archived_at: null,
      company_archived_at: "2026-12-01T00:00:00Z",
      readiness: { authored_requirements: "approved", rubric_id: "rub-1" },
    });
    const ready2 = samplePosition({ id: "pos-4", title: "Kỹ sư Frontend" });
    const { session } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath) => {
        if (apiPath === "/staff/v1/positions") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([ready1, noRubric, archivedComp, ready2], null),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const view = mount(IntakePositionDialog, {
      session,
      onClose: noop,
      onSelect: noop,
      onOpenPositions: noop,
    });
    try {
      const radios = () => view.findAll((n) => n.props.role === "radio");
      const continueBtn = () =>
        view.find((n) => n.type === "button" && n.text().trim() === "Tiếp tục");
      await view.waitFor(() => radios().length === 4);

      assert.equal(radios().filter((r) => r.props.tabIndex === 0).length, 1);
      assert.equal(radios()[0].props.tabIndex, 0);
      assert.ok(
        radios()
          .slice(1)
          .every((r) => r.props.tabIndex === -1),
      );

      radios()[0].focus();
      radios()[0].props.onFocus();
      await view.flush();

      let prevented = false;
      radios()[0].props.onKeyDown({
        key: "ArrowDown",
        preventDefault() {
          prevented = true;
        },
      });
      await view.flush();
      assert.equal(prevented, true);
      assert.equal(globalThis.document.activeElement, radios()[1]);
      assert.equal(radios()[1].props.tabIndex, 0);
      assert.equal(radios()[0].props.tabIndex, -1);
      assert.equal(radios()[1].props["aria-disabled"], true);
      const qaReason = globalThis.document.getElementById(
        radios()[1].props["aria-describedby"],
      );
      assert.ok(qaReason && qaReason.text().includes("bộ tiêu chí"));

      radios()[1].props.onClick();
      await view.flush();
      assert.equal(radios()[1].props["aria-checked"], false);
      assert.equal(continueBtn().props.disabled, true);

      radios()[1].props.onKeyDown({ key: "ArrowDown", preventDefault() {} });
      await view.flush();
      assert.equal(globalThis.document.activeElement, radios()[2]);
      assert.equal(radios()[2].props["aria-disabled"], true);
      assert.ok(radios()[2].text().includes("Công ty đã lưu trữ"));
      const compArchReason = globalThis.document.getElementById(
        radios()[2].props["aria-describedby"],
      );
      assert.ok(
        compArchReason &&
          compArchReason
            .text()
            .includes("Công ty đã lưu trữ nên không nhận CV."),
      );

      radios()[2].props.onClick();
      await view.flush();
      assert.equal(radios()[2].props["aria-checked"], false);
      assert.equal(continueBtn().props.disabled, true);

      radios()[2].props.onKeyDown({ key: "End", preventDefault() {} });
      await view.flush();
      assert.equal(globalThis.document.activeElement, radios()[3]);

      radios()[3].props.onKeyDown({ key: "Home", preventDefault() {} });
      await view.flush();
      assert.equal(globalThis.document.activeElement, radios()[0]);

      radios()[0].props.onKeyDown({ key: "ArrowUp", preventDefault() {} });
      await view.flush();
      assert.equal(globalThis.document.activeElement, radios()[3]);

      radios()[3].props.onClick();
      await view.flush();
      assert.equal(radios()[3].props["aria-checked"], true);
      assert.equal(continueBtn().props.disabled, false);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Part 2: network failure clears stale rows and uses the shared error message.
  {
    let callCount = 0;
    const { session } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath) => {
        if (apiPath === "/staff/v1/positions") {
          callCount += 1;
          if (callCount === 1) {
            return {
              response: { ok: true, status: 200 },
              data: positionsPage([
                samplePosition({ id: "pos-1", title: "Kỹ sư Backend" }),
              ]),
            };
          }
          throw new Error("network down");
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const view = mount(IntakePositionDialog, {
      session,
      onClose: noop,
      onSelect: noop,
      onOpenPositions: noop,
    });
    try {
      await view.waitFor(() => view.text().includes("Kỹ sư Backend"));
      const searchInput = view.find(
        (n) => n.type === "input" && n.props.type === "search",
      );
      const searchForm = view.find((n) => n.type === "form");
      searchInput.props.onChange({ target: { value: "Lỗi" } });
      await view.flush();
      searchForm.props.onSubmit({ preventDefault() {} });
      await view.waitFor(() =>
        view
          .text()
          .includes(
            "Chưa tải được danh sách vị trí. Kiểm tra quyền và kết nối.",
          ),
      );
      assert.equal(view.findAll((n) => n.props.role === "radio").length, 0);
      assert.equal(view.text().includes("Kỹ sư Backend"), false);
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("CandidateWorkspace Nạp CV flow opens picker then IntakeDialog titled Nạp CV · <positionTitle> and respects permissions", async () => {
  // Part 1: with position.read -> Nạp CV primary button opens picker, then IntakeDialog.
  {
    const metadata = sampleMetadata();
    const readyPos = samplePosition({
      id: "pos-be-1",
      title: "Kỹ sư Backend",
      company_name: "Công ty An Bình",
    });
    const permissions = ["candidate.read", "candidate.write", "position.read"];
    const { session, identity } = makeSessionAndAccess(
      permissions,
      async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: { identity, permissions },
          };
        }
        if (apiPath === "/staff/v1/positions") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([readyPos], null),
          };
        }
        if (apiPath === "/staff/v1/candidates/metadata") {
          return {
            response: { ok: true, status: 200 },
            data: metadata,
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );

    const view = mount(CandidateWorkspace, {
      session,
      client: makeCandidateClient(metadata),
      access: makeDesktopAccess(session, identity),
      selectedId: null,
      onSelect: noop,
      onOpenPositions: noop,
      blocked: false,
    });
    try {
      const intakeBtn = () =>
        view.find((n) => n.type === "button" && n.text().trim() === "Nạp CV");
      const manualBtn = () =>
        view.find(
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Thêm ứng viên không có CV",
        );

      await view.waitFor(
        () =>
          intakeBtn()?.props.disabled === false &&
          manualBtn()?.props.disabled === false,
      );
      assert.equal(intakeBtn().props["data-variant"], "default");
      assert.equal(manualBtn().props["data-variant"], "outline");

      intakeBtn().props.onClick();
      await view.waitFor(() => {
        const dialog = view.find((n) => n.props.role === "dialog");
        const continueBtn = findIn(
          dialog,
          (n) => n.type === "button" && n.text().trim() === "Tiếp tục",
        );
        return (
          dialog !== null &&
          findIn(
            dialog,
            (n) =>
              n.type === "h2" && n.text().trim() === "Chọn vị trí để nạp CV",
          ) !== null &&
          continueBtn?.props.disabled === false
        );
      });

      const pickerContinue = view.find(
        (n) => n.type === "button" && n.text().trim() === "Tiếp tục",
      );
      pickerContinue.props.onClick();

      await view.waitFor(() => {
        const dialog = view.find((n) => n.props.role === "dialog");
        return (
          dialog !== null &&
          findIn(
            dialog,
            (n) =>
              n.type === "h2" && n.text().trim() === "Nạp CV · Kỹ sư Backend",
          ) !== null &&
          !dialog.text().includes("Đang tải chính sách ứng viên")
        );
      });

      const intakeDialog = view.find((n) => n.props.role === "dialog");
      assert.equal(intakeDialog.text().includes("Sàng lọc lô"), false);
      const intakeForm = findIn(intakeDialog, (n) => n.type === "form");
      assert.ok(intakeForm);
      assert.equal(intakeForm.props["aria-label"], "Nạp CV");

      const runTitleInput = findIn(
        intakeDialog,
        (n) =>
          n.type === "input" && n.props["aria-label"] === "Tên lượt sàng lọc",
      );
      assert.ok(runTitleInput);
      assert.match(
        runTitleInput.props.value,
        /^Lô \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/u,
      );
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Part 2: without position.read -> Nạp CV button stays disabled.
  {
    const metadata = sampleMetadata();
    const permissions = ["candidate.read", "candidate.write"];
    const { session, identity } = makeSessionAndAccess(
      permissions,
      async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: { identity, permissions },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );

    const view = mount(CandidateWorkspace, {
      session,
      client: makeCandidateClient(metadata),
      access: makeDesktopAccess(session, identity),
      selectedId: null,
      onSelect: noop,
      onOpenPositions: noop,
      blocked: false,
    });
    try {
      const intakeBtn = () =>
        view.find((n) => n.type === "button" && n.text().trim() === "Nạp CV");
      const manualBtn = () =>
        view.find(
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Thêm ứng viên không có CV",
        );

      await view.waitFor(() => manualBtn()?.props.disabled === false);
      assert.equal(intakeBtn().props.disabled, true);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Part 3: clicking Mở vị trí tuyển dụng from the picker calls onOpenPositions without using location.hash.
  {
    const metadata = sampleMetadata();
    const permissions = ["candidate.read", "candidate.write", "position.read"];
    let openedPositions = 0;
    const { session, identity } = makeSessionAndAccess(
      permissions,
      async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: { identity, permissions },
          };
        }
        if (apiPath === "/staff/v1/positions") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([], null),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );

    const view = mount(CandidateWorkspace, {
      session,
      client: makeCandidateClient(metadata),
      access: makeDesktopAccess(session, identity),
      selectedId: null,
      onSelect: noop,
      onOpenPositions: () => {
        openedPositions += 1;
      },
      blocked: false,
    });
    try {
      const intakeBtn = () =>
        view.find((n) => n.type === "button" && n.text().trim() === "Nạp CV");
      await view.waitFor(() => intakeBtn()?.props.disabled === false);
      const hashBefore = globalThis.window.location.hash;

      intakeBtn().props.onClick();
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" && n.text().trim() === "Mở vị trí tuyển dụng",
          ) !== null,
      );
      view
        .find(
          (n) =>
            n.type === "button" && n.text().trim() === "Mở vị trí tuyển dụng",
        )
        .props.onClick();
      await view.flush();

      assert.equal(openedPositions, 1);
      assert.equal(
        view.find((n) => n.props.role === "dialog"),
        null,
      );
      assert.equal(globalThis.window.location.hash, hashBefore);
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("CandidateWorkspace keeps open IntakeDialog and typed title across blocked recovery with deferred /staff/v1/access", async () => {
  const metadata = sampleMetadata();
  const readyPos = samplePosition({
    id: "pos-be-keep",
    title: "Kỹ sư Backend",
    company_name: "Công ty An Bình",
  });
  const fullPermissions = [
    "candidate.read",
    "candidate.write",
    "position.read",
  ];
  let accessGate = null;
  const { session, identity } = makeSessionAndAccess(
    fullPermissions,
    async (apiPath) => {
      if (apiPath === "/staff/v1/access") {
        if (accessGate) return accessGate.promise;
        return {
          response: { ok: true, status: 200 },
          data: { identity, permissions: fullPermissions },
        };
      }
      if (apiPath === "/staff/v1/positions") {
        return {
          response: { ok: true, status: 200 },
          data: positionsPage([readyPos], null),
        };
      }
      if (apiPath === "/staff/v1/candidates/metadata") {
        return {
          response: { ok: true, status: 200 },
          data: metadata,
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  );

  const baseProps = {
    session,
    client: makeCandidateClient(metadata),
    access: makeDesktopAccess(session, identity),
    selectedId: null,
    onSelect: noop,
    onOpenPositions: noop,
    blocked: false,
  };
  const view = mount(CandidateWorkspace, baseProps);
  const titleInput = () => {
    const dialog = view.find((n) => n.props.role === "dialog");
    return findIn(
      dialog,
      (n) =>
        n.type === "input" && n.props["aria-label"] === "Tên lượt sàng lọc",
    );
  };
  try {
    await view.waitFor(
      () =>
        view.find(
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Nạp CV" &&
            !n.props.disabled,
        ) !== null,
    );
    view
      .find((n) => n.type === "button" && n.text().trim() === "Nạp CV")
      .props.onClick();
    await view.waitFor(() => {
      const dialog = view.find((n) => n.props.role === "dialog");
      const continueBtn = findIn(
        dialog,
        (n) => n.type === "button" && n.text().trim() === "Tiếp tục",
      );
      return continueBtn !== null && continueBtn.props.disabled === false;
    });
    view
      .find((n) => n.type === "button" && n.text().trim() === "Tiếp tục")
      .props.onClick();
    await view.waitFor(
      () =>
        titleInput() !== null &&
        !view.text().includes("Đang tải chính sách ứng viên"),
    );

    const typedTitle = "Lô giữ nguyên sau mất mạng";
    titleInput().props.onChange({ target: { value: typedTitle } });
    await view.flush();
    assert.equal(titleInput()?.props.value, typedTitle);

    // Connection drops: blocked becomes true and roleAccess resets to null.
    accessGate = deferred();
    view.rerender({ ...baseProps, blocked: true });
    await view.flush();
    assert.ok(view.text().includes("Chưa xác nhận được quyền hiện tại"));
    assert.equal(titleInput()?.props.value, typedTitle);

    // Connection returns: blocked becomes false while /staff/v1/access is still pending (roleAccess === null).
    view.rerender({ ...baseProps, blocked: false });
    await view.flush();
    await view.flush();
    assert.equal(
      titleInput()?.props.value,
      typedTitle,
      "IntakeDialog must stay mounted with typed title while /staff/v1/access is pending",
    );

    // /staff/v1/access resolves with full permissions: typed title remains intact.
    accessGate.resolve({
      response: { ok: true, status: 200 },
      data: { identity, permissions: fullPermissions },
    });
    accessGate = null;
    await view.waitFor(
      () => !view.text().includes("Đang xác nhận quyền xem hồ sơ"),
    );
    assert.equal(titleInput()?.props.value, typedTitle);

    // When /staff/v1/access resolves WITHOUT position.read, the dialog closes.
    accessGate = deferred();
    view.rerender({ ...baseProps, blocked: true });
    await view.flush();
    view.rerender({ ...baseProps, blocked: false });
    await view.flush();
    accessGate.resolve({
      response: { ok: true, status: 200 },
      data: { identity, permissions: ["candidate.read", "candidate.write"] },
    });
    accessGate = null;
    await view.waitFor(
      () => view.find((n) => n.props.role === "dialog") === null,
    );
  } finally {
    accessGate?.resolve({
      response: { ok: true, status: 200 },
      data: { identity, permissions: fullPermissions },
    });
    view.unmount();
    session.clear();
  }
});

test("CompanyPositionFields and CreateApplicationDialog auto-preselect single ready position and handle unready or empty states", async () => {
  const comp1 = sampleCompany({ id: "comp-1", name: "Công ty Phương Đông" });
  const comp2 = sampleCompany({ id: "comp-2", name: "Công ty Minh Quang" });
  const readyPos = samplePosition({
    id: "pos-ready",
    company_id: "comp-1",
    title: "Kỹ sư Backend",
    readiness: { authored_requirements: "approved", rubric_id: "rub-1" },
  });
  const unreadyPos = samplePosition({
    id: "pos-unready",
    company_id: "comp-1",
    title: "Kỹ sư Dữ liệu",
    readiness: { authored_requirements: "approved", rubric_id: null },
  });

  // Scenario A: 1 company (next_after: null) + 1 ready + 1 unready position (next_after: null).
  {
    const { session } = makeSessionAndAccess(["company.read", "position.read"]);
    const positionCalls = [];
    const submitted = [];
    const repository = {
      companies: async () => companiesPage([comp1], null),
      positions: async (companyId, after) => {
        positionCalls.push({ companyId, after });
        return positionsPage([readyPos, unreadyPos], null);
      },
    };
    const view = mount(CreateApplicationDialog, {
      session,
      repository,
      pending: false,
      locked: false,
      error: null,
      onClose: noop,
      onRetry: noop,
      onSubmit: (positionId) => {
        submitted.push(positionId);
      },
      onRestoreFocus: noop,
    });
    try {
      const submitBtn = () =>
        view.find((n) => n.type === "button" && n.props.type === "submit");
      const optionByValue = (value) =>
        view.find(
          (n) => n.props.role === "option" && n.props["data-value"] === value,
        );

      await view.waitFor(
        () =>
          submitBtn()?.props.disabled === false &&
          optionByValue("pos-ready")?.props["aria-selected"] === true,
      );

      assert.deepEqual(positionCalls, [{ companyId: "comp-1", after: null }]);
      assert.equal(optionByValue("comp-1").props["aria-selected"], true);
      assert.equal(optionByValue("pos-ready").props["aria-selected"], true);
      assert.equal(
        optionByValue("pos-ready").props["data-disabled"],
        undefined,
      );

      const unreadyOpt = optionByValue("pos-unready");
      assert.ok(unreadyOpt);
      assert.equal(unreadyOpt.props["data-disabled"], "");
      assert.equal(
        unreadyOpt.text(),
        `${unreadyPos.title} (chưa có bộ tiêu chí đã duyệt)`,
      );

      // Clicking a disabled option does not change selection or auto-submit.
      unreadyOpt.props.onClick({});
      await view.flush();
      assert.equal(optionByValue("pos-ready").props["aria-selected"], true);
      assert.deepEqual(submitted, []);

      assert.equal(submitBtn().text().trim(), "Đưa vào vị trí");
      assert.equal(submitBtn().props.disabled, false);

      const form = view.find((n) => n.type === "form");
      form.props.onSubmit({ preventDefault() {} });
      assert.deepEqual(submitted, ["pos-ready"]);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Scenario B1: 2 companies -> does not auto-preselect company or load positions until chosen.
  {
    const { session } = makeSessionAndAccess(["company.read", "position.read"]);
    const positionCalls = [];
    const repository = {
      companies: async () => companiesPage([comp1, comp2], null),
      positions: async (companyId, after) => {
        positionCalls.push({ companyId, after });
        return positionsPage([readyPos], null);
      },
    };
    const view = mount(CreateApplicationDialog, {
      session,
      repository,
      pending: false,
      locked: false,
      error: null,
      onClose: noop,
      onRetry: noop,
      onSubmit: noop,
      onRestoreFocus: noop,
    });
    try {
      const optionByValue = (value) =>
        view.find(
          (n) => n.props.role === "option" && n.props["data-value"] === value,
        );
      const submitBtn = () =>
        view.find((n) => n.type === "button" && n.props.type === "submit");

      await view.waitFor(() => optionByValue("comp-2") !== null);
      assert.equal(optionByValue("comp-1").props["aria-selected"], false);
      assert.equal(optionByValue("comp-2").props["aria-selected"], false);
      assert.equal(positionCalls.length, 0);
      assert.equal(submitBtn().props.disabled, true);

      optionByValue("comp-1").props.onClick({});
      await view.waitFor(
        () => optionByValue("pos-ready")?.props["aria-selected"] === true,
      );
      assert.deepEqual(positionCalls, [{ companyId: "comp-1", after: null }]);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Scenario B2: 1 company with next_after !== null -> does not auto-preselect or load positions.
  {
    const { session } = makeSessionAndAccess(["company.read", "position.read"]);
    const positionCalls = [];
    const repository = {
      companies: async () => companiesPage([comp1], "comp-page-2"),
      positions: async (companyId, after) => {
        positionCalls.push({ companyId, after });
        return positionsPage([readyPos], null);
      },
    };
    const view = mount(CreateApplicationDialog, {
      session,
      repository,
      pending: false,
      locked: false,
      error: null,
      onClose: noop,
      onRetry: noop,
      onSubmit: noop,
      onRestoreFocus: noop,
    });
    try {
      const optionByValue = (value) =>
        view.find(
          (n) => n.props.role === "option" && n.props["data-value"] === value,
        );
      const submitBtn = () =>
        view.find((n) => n.type === "button" && n.props.type === "submit");

      await view.waitFor(() => view.text().includes("Xem thêm công ty"));
      assert.equal(optionByValue("comp-1").props["aria-selected"], false);
      assert.equal(positionCalls.length, 0);
      assert.equal(submitBtn().props.disabled, true);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Scenario C: selected company has 0 ready positions (next_after: null) -> single company-scoped status and onOpenPositions skips focus restore.
  {
    const { session } = makeSessionAndAccess(["company.read", "position.read"]);
    let closed = false;
    let openedPositions = 0;
    let restoredFocus = 0;
    const repository = {
      companies: async () => companiesPage([comp1], null),
      positions: async () => positionsPage([unreadyPos], null),
    };
    const view = mount(CreateApplicationDialog, {
      session,
      repository,
      pending: false,
      locked: false,
      error: null,
      onClose: () => {
        closed = true;
      },
      onRetry: noop,
      onSubmit: noop,
      onRestoreFocus: () => {
        restoredFocus += 1;
      },
      onOpenPositions: () => {
        openedPositions += 1;
      },
    });
    try {
      await view.waitFor(() =>
        view
          .text()
          .includes(
            "Công ty này chưa có vị trí nào nhận được CV. Chọn công ty khác hoặc mở vị trí tuyển dụng.",
          ),
      );
      assert.equal(view.findAll((n) => n.props.role === "status").length, 1);
      assert.equal(
        view.text().includes("Công ty chưa có vị trí đang hoạt động."),
        false,
      );
      const submitBtn = view.find(
        (n) => n.type === "button" && n.props.type === "submit",
      );
      assert.equal(submitBtn.props.disabled, true);

      const openPositionsBtn = view.find(
        (n) =>
          n.type === "button" && n.text().trim() === "Mở vị trí tuyển dụng",
      );
      assert.ok(openPositionsBtn);
      openPositionsBtn.props.onClick();
      assert.equal(closed, true);
      assert.equal(openedPositions, 1);
    } finally {
      view.unmount();
      session.clear();
    }
    assert.equal(restoredFocus, 0);
  }

  // Scenario D: 0 companies (next_after: null) -> exactly one status message + fallback hash navigation.
  {
    const { session } = makeSessionAndAccess(["company.read", "position.read"]);
    let closed = false;
    let opened = 0;
    const repository = {
      companies: async () => companiesPage([], null),
      positions: async () => positionsPage([], null),
    };
    const view = mount(CreateApplicationDialog, {
      session,
      repository,
      pending: false,
      locked: false,
      error: null,
      onClose: () => {
        closed = true;
      },
      onRetry: noop,
      onSubmit: noop,
      onRestoreFocus: noop,
      onOpenPositions: () => {
        opened += 1;
      },
    });
    try {
      await view.waitFor(() =>
        view.text().includes("Chưa có công ty đang hoạt động."),
      );
      assert.equal(view.findAll((n) => n.props.role === "status").length, 1);
      assert.equal(
        view.text().includes("Chưa có vị trí nào nhận được CV."),
        false,
      );
      assert.equal(
        view.text().includes("Công ty này chưa có vị trí nào nhận được CV."),
        false,
      );
      const openPositionsBtn = view.find(
        (n) =>
          n.type === "button" && n.text().trim() === "Mở vị trí tuyển dụng",
      );
      assert.ok(openPositionsBtn);
      openPositionsBtn.props.onClick();
      assert.equal(closed, true);
      assert.equal(opened, 1);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // Scenario E: 1 company with 0 positions (next_after: null) -> exactly one status message (no duplicate line).
  {
    const { session } = makeSessionAndAccess(["company.read", "position.read"]);
    const repository = {
      companies: async () => companiesPage([comp1], null),
      positions: async () => positionsPage([], null),
    };
    const view = mount(CreateApplicationDialog, {
      session,
      repository,
      pending: false,
      locked: false,
      error: null,
      onClose: noop,
      onRetry: noop,
      onSubmit: noop,
      onRestoreFocus: noop,
    });
    try {
      await view.waitFor(() =>
        view
          .text()
          .includes(
            "Công ty này chưa có vị trí nào nhận được CV. Chọn công ty khác hoặc mở vị trí tuyển dụng.",
          ),
      );
      assert.equal(view.findAll((n) => n.props.role === "status").length, 1);
      assert.equal(
        view.text().includes("Công ty chưa có vị trí đang hoạt động."),
        false,
      );
      const openPositionsBtn = view.find(
        (n) =>
          n.type === "button" && n.text().trim() === "Mở vị trí tuyển dụng",
      );
      assert.ok(openPositionsBtn);
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("PositionsSection remembers search and page across open/return, focuses h1 via main.tsx selectCompany, and clears on logout", async () => {
  const mainSource = ts.createSourceFile(
    "apps/desktop/src/main.tsx",
    readFileSync(path.join(REPO_ROOT, "apps/desktop/src/main.tsx"), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const companyHashNode = mainSource.statements.find(
    (node) =>
      ts.isFunctionDeclaration(node) && node.name?.text === "companyHash",
  );
  const shellNode = mainSource.statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === "Shell",
  );
  const selectCompanyNode = shellNode?.body?.statements.find(
    (node) =>
      ts.isFunctionDeclaration(node) && node.name?.text === "selectCompany",
  );
  assert.ok(
    companyHashNode && selectCompanyNode,
    "main.tsx selectCompany must remain discoverable",
  );

  const comp1 = sampleCompany({ id: "comp-1", name: "Công ty Phương Đông" });
  const posPage1 = samplePosition({
    id: "pos-kt-1",
    company_id: "comp-1",
    company_name: comp1.name,
    title: "Kế toán viên",
  });
  const posPage2 = samplePosition({
    id: "pos-kt-2",
    company_id: "comp-1",
    company_name: comp1.name,
    title: "Kế toán tổng hợp",
  });
  const posDefault = samplePosition({
    id: "pos-all-1",
    company_id: "comp-1",
    company_name: comp1.name,
    title: "Kỹ sư Backend",
  });
  const positionConstraints = {
    title_characters: 200,
    search_characters: 120,
    content_characters: 20_000,
    source_characters: 500,
    rubric_title_characters: 200,
    criterion_title_characters: 200,
    level_description_characters: 1000,
    max_criteria: 30,
    reason_characters: 500,
  };
  const permissions = ["company.read", "position.read"];
  const allPositionQueries = [];
  const { session, identity, accessSnapshot } = makeSessionAndAccess(
    permissions,
    async (apiPath, options) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: { identity, permissions },
        };
      }
      if (apiPath === "/staff/v1/company-owners") {
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      if (apiPath === "/staff/v1/companies") {
        return {
          response: { ok: true, status: 200 },
          data: companiesPage([comp1], null),
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}" &&
        options?.params?.path?.company_id === "comp-1"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: comp1,
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions" &&
        options?.params?.path?.company_id === "comp-1"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [posPage2],
            next_after: null,
            limit: 25,
            constraints: positionConstraints,
          },
        };
      }
      if (apiPath === "/staff/v1/positions") {
        const query = options?.params?.query ?? {};
        allPositionQueries.push(query);
        if (query.q === "kế toán" && query.after === "cur-2") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([posPage2], null),
          };
        }
        if (query.q === "kế toán") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([posPage1], "cur-2"),
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: positionsPage([posDefault], null),
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  );

  const desktopAccess = makeDesktopAccess(session, identity);
  const activeShellAccess = {
    authority: null,
    state: "ready",
    value: accessSnapshot,
    errorMessage: "",
  };
  let setRouteCompanyId = noop;
  const scheduledFocus = [];
  const navigatedRoutes = [];
  const openedPositions = [];

  const routeContext = vm.createContext({
    navigation: { page: "positions" },
    go: (route, then) => {
      navigatedRoutes.push(route);
      const nextId = route.startsWith("positions/")
        ? decodeURIComponent(route.slice("positions/".length))
        : null;
      setRouteCompanyId(nextId);
      then?.();
    },
    focusHeading: () => {
      scheduledFocus.push(focusScreenHeading);
    },
  });
  vm.runInContext(
    ts.transpileModule(
      `${companyHashNode.getText(mainSource)}\n${selectCompanyNode.getText(mainSource)}\nglobalThis.selectCompany = selectCompany;`,
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
    ).outputText,
    routeContext,
  );

  function PositionsRouteHarness({ initialCompanyId }) {
    const [companyId, setCompanyId] = HarnessReact.useState(initialCompanyId);
    setRouteCompanyId = setCompanyId;
    return HarnessReact.createElement(PositionsSection, {
      access: desktopAccess,
      activeShellAccess,
      blocked: false,
      companyId,
      positionRequest: null,
      onPositionRequestTaken: noop,
      onSelectCompany: (id) => {
        routeContext.selectCompany(id);
      },
      onOpenPosition: (companyIdValue, positionIdValue) => {
        openedPositions.push({
          companyId: companyIdValue,
          positionId: positionIdValue,
        });
        setCompanyId(companyIdValue);
      },
      onAccessRecheck: async () => true,
    });
  }

  let view = mount(PositionsRouteHarness, { initialCompanyId: null });
  const prevQuerySelector = globalThis.document.querySelector;
  globalThis.document.querySelector = (selector) => {
    if (selector === "main h1" || selector === "h1") {
      return view.find((n) => n.type === "h1");
    }
    return null;
  };
  try {
    await view.waitFor(() => view.text().includes("Kỹ sư Backend"));

    const searchInput = () =>
      view.find((n) => n.type === "input" && n.props.type === "search");
    const searchForm = () =>
      view.find(
        (n) =>
          n.type === "form" &&
          n.props["aria-label"] === "Tìm vị trí tuyển dụng",
      );
    const nextBtn = () =>
      view.find((n) => n.type === "button" && n.text().trim() === "Trang tiếp");
    const prevBtn = () =>
      view.find(
        (n) => n.type === "button" && n.text().trim() === "Trang trước",
      );

    searchInput().props.onChange({ target: { value: "kế toán" } });
    await view.flush();
    searchForm().props.onSubmit({ preventDefault() {} });
    await view.waitFor(
      () =>
        view.text().includes("Kế toán viên") &&
        nextBtn()?.props.disabled === false,
    );

    nextBtn().props.onClick();
    await view.waitFor(
      () =>
        view.text().includes("Kế toán tổng hợp") &&
        prevBtn()?.props.disabled === false,
    );

    const posButton = view.find(
      (n) => n.type === "button" && n.text().trim() === "Kế toán tổng hợp",
    );
    assert.ok(posButton);
    posButton.props.onClick({ stopPropagation() {} });
    await view.waitFor(
      () =>
        view.find(
          (n) =>
            n.props.role === "region" &&
            n.props["aria-label"] === "Vị trí và tiêu chí đánh giá",
        ) !== null &&
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Tất cả vị trí",
        ) !== null,
    );
    assert.deepEqual(openedPositions, [
      { companyId: "comp-1", positionId: "pos-kt-2" },
    ]);

    const queriesBeforeReturn = allPositionQueries.length;
    const backBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Tất cả vị trí",
    );
    backBtn.props.onClick();

    await view.waitFor(
      () =>
        view.find(
          (n) => n.props["aria-label"] === "Tất cả vị trí tuyển dụng",
        ) !== null && view.text().includes("Kế toán tổng hợp"),
    );

    assert.deepEqual(navigatedRoutes, ["positions"]);
    assert.equal(scheduledFocus.length, 1);
    const returnQuery = allPositionQueries[queriesBeforeReturn];
    assert.equal(returnQuery.q, "kế toán");
    assert.equal(returnQuery.after, "cur-2");
    assert.equal(searchInput().props.value, "kế toán");
    assert.equal(prevBtn().props.disabled, false);

    scheduledFocus[0]();
    const heading = view.find((n) => n.type === "h1");
    assert.ok(heading);
    assert.equal(heading.props.tabIndex, -1);
    assert.equal(heading.text().trim(), "Vị trí tuyển dụng");
    assert.equal(globalThis.document.activeElement, heading);

    // Logging out clears screen memory so a fresh sign-in starts at empty search, page 1.
    view.unmount();
    session.clear();
    session.accept(session.ticket(), { token: "synthetic-token-2", identity });

    const queriesAfterLogout = allPositionQueries.length;
    view = mount(PositionsRouteHarness, { initialCompanyId: null });
    await view.waitFor(() => view.text().includes("Kỹ sư Backend"));
    const freshQuery = allPositionQueries[queriesAfterLogout];
    assert.equal("q" in freshQuery, false);
    assert.equal("after" in freshQuery, false);
    assert.equal(searchInput().props.value, "");
  } finally {
    if (globalThis.document) {
      globalThis.document.querySelector = prevQuerySelector;
    }
    view.unmount();
    session.clear();
  }
});

test("AllPositionsPage steps back automatically when a remembered later page comes back empty without flashing empty copy", async () => {
  // 1) Unfiltered remembered page 2 comes back empty -> steps back to page 1 without flashing empty copy.
  {
    const posPage1 = samplePosition({
      id: "pos-p1",
      title: "Kỹ sư Hệ thống",
    });
    const posPage2 = samplePosition({
      id: "pos-p2",
      title: "Chuyên viên Dữ liệu",
    });
    const queries = [];
    let page2Archived = false;
    let emptyPage2Gate = null;
    let refetchPage1Gate = null;
    const { session, accessSnapshot } = makeSessionAndAccess(
      ["position.read", "position.write"],
      async (apiPath, options) => {
        if (apiPath === "/staff/v1/positions") {
          const query = options?.params?.query ?? {};
          queries.push(query);
          if (page2Archived) {
            if (query.after === "cur-2") {
              return emptyPage2Gate.promise;
            }
            return refetchPage1Gate.promise;
          }
          if (query.after === "cur-2") {
            return {
              response: { ok: true, status: 200 },
              data: positionsPage([posPage2], null),
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([posPage1], "cur-2"),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const props = {
      session,
      accessSnapshot,
      accessState: "ready",
      accessErrorMessage: "",
      blocked: false,
      onAccessRecheck: async () => true,
      onOpenPosition: noop,
      onOpenCompany: noop,
    };

    let view = mount(AllPositionsPage, props);
    try {
      const nextBtn = () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Trang tiếp",
        );
      await view.waitFor(
        () =>
          view.text().includes("Kỹ sư Hệ thống") &&
          nextBtn()?.props.disabled === false,
      );
      nextBtn().props.onClick();
      await view.flush();
      await view.waitFor(() => view.text().includes("Chuyên viên Dữ liệu"));

      view.unmount();
      page2Archived = true;
      emptyPage2Gate = deferred();
      refetchPage1Gate = deferred();
      const queriesBeforeReturn = queries.length;

      view = mount(AllPositionsPage, props);
      const statusNode = () =>
        view.find((n) => n.type === "p" && n.props.role === "status");
      const prevBtn = () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Trang trước",
        );

      assert.equal(queries.length, queriesBeforeReturn + 1);
      assert.equal(queries.at(-1).after, "cur-2");
      assert.equal(statusNode().text().trim(), "Đang tải danh sách vị trí…");

      emptyPage2Gate.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([], null),
      });
      await view.waitFor(
        () =>
          queries.length === queriesBeforeReturn + 2 ||
          view.text().includes("Chưa có vị trí nào"),
      );
      assert.equal(queries.length, queriesBeforeReturn + 2);
      assert.equal("after" in queries.at(-1), false);
      assert.equal(view.text().includes("Chưa có vị trí nào"), false);
      assert.equal(view.text().includes("Trang 2: 0 vị trí"), false);
      assert.equal(statusNode().text().trim(), "Đang tải danh sách vị trí…");

      refetchPage1Gate.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([posPage1], null),
      });
      await view.waitFor(() => view.text().includes("Kỹ sư Hệ thống"));
      assert.equal(statusNode().text().trim(), "Trang 1: 1 vị trí");
      // The only page left needs no paging.
      assert.equal(prevBtn(), null);
      assert.equal(nextBtn(), null);
      assert.equal(view.text().includes("Chưa có vị trí nào"), false);
    } finally {
      emptyPage2Gate?.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([], null),
      });
      refetchPage1Gate?.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([], null),
      });
      view.unmount();
      session.clear();
    }
  }

  // 2) Filtered remembered page 2 comes back empty -> keeps query and shows page 1 matches without flashing empty search.
  {
    const otherPos = samplePosition({
      id: "pos-other",
      title: "Kỹ sư Backend",
    });
    const ktPage1 = samplePosition({ id: "pos-kt-1", title: "Kế toán viên" });
    const ktPage2 = samplePosition({
      id: "pos-kt-2",
      title: "Kế toán tổng hợp",
    });
    const queries = [];
    let page2Archived = false;
    let emptyPage2Gate = null;
    let refetchPage1Gate = null;
    const { session, accessSnapshot } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath, options) => {
        if (apiPath === "/staff/v1/positions") {
          const query = options?.params?.query ?? {};
          queries.push(query);
          if (page2Archived && query.q === "kế toán") {
            if (query.after === "cur-kt-2") {
              return emptyPage2Gate.promise;
            }
            return refetchPage1Gate.promise;
          }
          if (query.q === "kế toán" && query.after === "cur-kt-2") {
            return {
              response: { ok: true, status: 200 },
              data: positionsPage([ktPage2], null),
            };
          }
          if (query.q === "kế toán") {
            return {
              response: { ok: true, status: 200 },
              data: positionsPage([ktPage1], "cur-kt-2"),
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([otherPos], null),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const props = {
      session,
      accessSnapshot,
      accessState: "ready",
      accessErrorMessage: "",
      blocked: false,
      onAccessRecheck: async () => true,
      onOpenPosition: noop,
      onOpenCompany: noop,
    };

    let view = mount(AllPositionsPage, props);
    try {
      const searchInput = () =>
        view.find((n) => n.type === "input" && n.props.type === "search");
      const searchForm = () =>
        view.find(
          (n) =>
            n.type === "form" &&
            n.props["aria-label"] === "Tìm vị trí tuyển dụng",
        );
      const nextBtn = () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Trang tiếp",
        );

      await view.waitFor(() => view.text().includes("Kỹ sư Backend"));
      searchInput().props.onChange({ target: { value: "kế toán" } });
      await view.flush();
      searchForm().props.onSubmit({ preventDefault() {} });
      await view.flush();
      await view.waitFor(
        () =>
          view.text().includes("Kế toán viên") &&
          nextBtn()?.props.disabled === false &&
          nextBtn()?.props["aria-disabled"] === undefined,
      );
      nextBtn().props.onClick();
      await view.flush();
      await view.waitFor(() => view.text().includes("Kế toán tổng hợp"));

      view.unmount();
      page2Archived = true;
      emptyPage2Gate = deferred();
      refetchPage1Gate = deferred();
      const queriesBeforeReturn = queries.length;

      view = mount(AllPositionsPage, props);
      const statusNode = () =>
        view.find((n) => n.type === "p" && n.props.role === "status");
      assert.equal(queries.at(-1).q, "kế toán");
      assert.equal(queries.at(-1).after, "cur-kt-2");

      emptyPage2Gate.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([], null),
      });
      await view.waitFor(
        () =>
          queries.length === queriesBeforeReturn + 2 ||
          view.text().includes("Không tìm thấy vị trí phù hợp."),
      );
      assert.equal(queries.length, queriesBeforeReturn + 2);
      assert.equal(queries.at(-1).q, "kế toán");
      assert.equal("after" in queries.at(-1), false);
      assert.equal(
        view.text().includes("Không tìm thấy vị trí phù hợp."),
        false,
      );

      refetchPage1Gate.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([ktPage1], null),
      });
      await view.waitFor(() => view.text().includes("Kế toán viên"));
      assert.equal(searchInput().props.value, "kế toán");
      assert.equal(statusNode().text().trim(), "Trang 1: 1 vị trí");
    } finally {
      emptyPage2Gate?.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([], null),
      });
      refetchPage1Gate?.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([], null),
      });
      view.unmount();
      session.clear();
    }
  }

  // 3) Remembered page 2 is empty and page 1 is also empty -> stops at page 1 and shows the empty notice.
  {
    const posPage1 = samplePosition({ id: "pos-e1", title: "Vị trí 1" });
    const posPage2 = samplePosition({ id: "pos-e2", title: "Vị trí 2" });
    const queries = [];
    let allArchived = false;
    const { session, accessSnapshot } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath, options) => {
        if (apiPath === "/staff/v1/positions") {
          const query = options?.params?.query ?? {};
          queries.push(query);
          if (allArchived) {
            return {
              response: { ok: true, status: 200 },
              data: positionsPage([], null),
            };
          }
          if (query.after === "cur-2") {
            return {
              response: { ok: true, status: 200 },
              data: positionsPage([posPage2], null),
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([posPage1], "cur-2"),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const props = {
      session,
      accessSnapshot,
      accessState: "ready",
      accessErrorMessage: "",
      blocked: false,
      onAccessRecheck: async () => true,
      onOpenPosition: noop,
      onOpenCompany: noop,
    };

    let view = mount(AllPositionsPage, props);
    try {
      const nextBtn = () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Trang tiếp",
        );
      await view.waitFor(() => nextBtn()?.props.disabled === false);
      nextBtn().props.onClick();
      await view.flush();
      await view.waitFor(() => view.text().includes("Vị trí 2"));

      view.unmount();
      allArchived = true;
      const queriesBeforeReturn = queries.length;

      view = mount(AllPositionsPage, props);
      await view.waitFor(() =>
        view.text().includes("Chưa có vị trí nào đang hoạt động."),
      );
      assert.deepEqual(
        queries.slice(queriesBeforeReturn).map((q) => q.after ?? null),
        ["cur-2", null],
      );
      const statusNode = view.find(
        (n) => n.type === "p" && n.props.role === "status",
      );
      assert.equal(statusNode.text().trim(), "Trang 1: 0 vị trí");
    } finally {
      view.unmount();
      session.clear();
    }
  }
});

test("AllPositionsPage and IntakePositionDialog keep focus on paging buttons with aria-disabled while loading, announce pages via status, and focus search on Xóa từ khóa", async () => {
  const pos1 = samplePosition({ id: "pos-1", title: "Vị trí 1" });
  const pos2 = samplePosition({ id: "pos-2", title: "Vị trí 2" });
  const pos3 = samplePosition({ id: "pos-3", title: "Vị trí 3" });

  // Part 1: AllPositionsPage paging focus, loading guard, status announcements, and Xóa từ khóa focus.
  {
    const queries = [];
    const gates = [];
    let pendingGate = null;
    const queueGate = () => {
      const gate = deferred();
      gates.push(gate);
      pendingGate = gate;
      return gate;
    };
    const gate1 = queueGate();
    const { session, accessSnapshot } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath, options) => {
        if (apiPath === "/staff/v1/positions") {
          const query = options?.params?.query ?? {};
          queries.push(query);
          if (pendingGate !== null) {
            const gate = pendingGate;
            pendingGate = null;
            return gate.promise;
          }
          if (query.q === "Không khớp") {
            return {
              response: { ok: true, status: 200 },
              data: positionsPage([], null),
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([pos1], "cur-2"),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );

    const view = mount(AllPositionsPage, {
      session,
      accessSnapshot,
      accessState: "ready",
      accessErrorMessage: "",
      blocked: false,
      onAccessRecheck: async () => true,
      onOpenPosition: noop,
      onOpenCompany: noop,
    });
    try {
      const findStatus = () =>
        view.find((n) => n.type === "p" && n.props.role === "status");
      const prevBtn = () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Trang trước",
        );
      const nextBtn = () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Trang tiếp",
        );
      const searchInput = () =>
        view.find((n) => n.type === "input" && n.props.type === "search");
      const searchForm = () =>
        view.find(
          (n) =>
            n.type === "form" &&
            n.props["aria-label"] === "Tìm vị trí tuyển dụng",
        );

      const statusNode = findStatus();
      assert.ok(statusNode);
      assert.equal(statusNode.text().trim(), "Đang tải danh sách vị trí…");

      gate1.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([pos1], "cur-2"),
      });
      await view.waitFor(() => view.text().includes("Vị trí 1"));
      assert.equal(findStatus(), statusNode);
      assert.equal(statusNode.text().trim(), "Trang 1: 1 vị trí");
      assert.equal(prevBtn().props.disabled, true);
      assert.equal(prevBtn().props["aria-disabled"], undefined);
      assert.equal(nextBtn().props.disabled, false);
      assert.equal(nextBtn().props["aria-disabled"], undefined);

      const nextButton = nextBtn();
      nextButton.focus();
      assert.equal(globalThis.document.activeElement, nextButton);

      const gate2 = queueGate();
      nextButton.props.onClick();
      await view.flush();
      assert.equal(queries.length, 2);
      assert.equal(queries.at(-1).after, "cur-2");
      assert.equal(nextBtn(), nextButton);
      assert.equal(nextButton.props.disabled, false);
      assert.equal(nextButton.props["aria-disabled"], true);
      assert.equal(globalThis.document.activeElement, nextButton);
      assert.equal(statusNode.text().trim(), "Đang tải danh sách vị trí…");

      // A second Enter while loading must not push the same cursor twice.
      nextButton.props.onClick();
      await view.flush();
      assert.equal(queries.length, 2);

      gate2.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([pos2], "cur-3"),
      });
      await view.waitFor(
        () =>
          view.text().includes("Vị trí 2") &&
          nextBtn().props["aria-disabled"] === undefined,
      );
      assert.equal(findStatus(), statusNode);
      assert.equal(statusNode.text().trim(), "Trang 2: 1 vị trí");
      assert.equal(globalThis.document.activeElement, nextButton);
      assert.equal(nextButton.props.disabled, false);

      const gate3 = queueGate();
      nextButton.props.onClick();
      await view.flush();
      assert.equal(queries.length, 3);
      assert.equal(queries.at(-1).after, "cur-3");

      gate3.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([pos3], null),
      });
      await view.waitFor(() => view.text().includes("Vị trí 3"));
      assert.equal(findStatus(), statusNode);
      assert.equal(statusNode.text().trim(), "Trang 3: 1 vị trí");
      assert.equal(nextBtn().props.disabled, true);
      assert.equal(nextBtn().props["aria-disabled"], undefined);

      const prevButton = prevBtn();
      prevButton.focus();
      const gateBack2 = queueGate();
      prevButton.props.onClick();
      await view.flush();
      assert.equal(queries.length, 4);
      assert.equal(queries.at(-1).after, "cur-2");
      assert.equal(prevButton.props.disabled, false);
      assert.equal(prevButton.props["aria-disabled"], true);
      assert.equal(globalThis.document.activeElement, prevButton);
      assert.equal(statusNode.text().trim(), "Đang tải danh sách vị trí…");

      // A second Enter on Trang trước while loading must not skip to page 1.
      prevButton.props.onClick();
      await view.flush();
      assert.equal(queries.length, 4);

      gateBack2.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([pos2], "cur-3"),
      });
      await view.waitFor(
        () =>
          view.text().includes("Vị trí 2") &&
          prevBtn().props["aria-disabled"] === undefined,
      );
      assert.equal(findStatus(), statusNode);
      assert.equal(statusNode.text().trim(), "Trang 2: 1 vị trí");
      assert.equal(globalThis.document.activeElement, prevButton);

      // Clearing an empty search moves focus back to the search input.
      searchInput().props.onChange({ target: { value: "Không khớp" } });
      await view.flush();
      searchForm().props.onSubmit({ preventDefault() {} });
      await view.flush();
      await view.waitFor(() =>
        view.text().includes("Không tìm thấy vị trí phù hợp."),
      );
      const clearBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Xóa từ khóa",
      );
      assert.ok(clearBtn);
      clearBtn.focus();
      assert.equal(globalThis.document.activeElement, clearBtn);

      clearBtn.props.onClick();
      await view.flush();
      assert.equal(globalThis.document.activeElement, searchInput());
      await view.waitFor(() => view.text().includes("Vị trí 1"));
      assert.equal(globalThis.document.activeElement, searchInput());
      assert.equal(statusNode.text().trim(), "Trang 1: 1 vị trí");
    } finally {
      for (const gate of gates) {
        gate.resolve({
          response: { ok: true, status: 200 },
          data: positionsPage([], null),
        });
      }
      view.unmount();
      session.clear();
    }
  }

  // Part 2: IntakePositionDialog paging focus, loading guard, status announcements, and Xóa từ khóa focus.
  {
    const queries = [];
    const gates = [];
    let pendingGate = null;
    const queueGate = () => {
      const gate = deferred();
      gates.push(gate);
      pendingGate = gate;
      return gate;
    };
    const gate1 = queueGate();
    const { session } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath, options) => {
        if (apiPath === "/staff/v1/positions") {
          const query = options?.params?.query ?? {};
          queries.push(query);
          if (pendingGate !== null) {
            const gate = pendingGate;
            pendingGate = null;
            return gate.promise;
          }
          if (query.q === "Không khớp") {
            return {
              response: { ok: true, status: 200 },
              data: positionsPage([], null),
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([pos1], "cur-2"),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );

    const view = mount(IntakePositionDialog, {
      session,
      onClose: noop,
      onSelect: noop,
      onOpenPositions: noop,
    });
    try {
      const findStatus = () =>
        view.find((n) => n.type === "p" && n.props.role === "status");
      const prevBtn = () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Trang trước",
        );
      const nextBtn = () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Trang tiếp",
        );
      const searchInput = () =>
        view.find((n) => n.type === "input" && n.props.type === "search");
      const searchForm = () => view.find((n) => n.type === "form");

      const statusNode = findStatus();
      assert.ok(statusNode);
      assert.equal(statusNode.text().trim(), "Đang tải danh sách vị trí…");

      gate1.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([pos1], "cur-2"),
      });
      await view.waitFor(() => view.text().includes("Vị trí 1"));
      assert.equal(findStatus(), statusNode);
      assert.equal(statusNode.text().trim(), "Trang 1: 1 vị trí");
      assert.equal(prevBtn().props.disabled, true);
      assert.equal(prevBtn().props["aria-disabled"], undefined);
      assert.equal(nextBtn().props.disabled, false);
      assert.equal(nextBtn().props["aria-disabled"], undefined);

      const nextButton = nextBtn();
      nextButton.focus();
      const gate2 = queueGate();
      nextButton.props.onClick();
      await view.flush();
      assert.equal(queries.length, 2);
      assert.equal(queries.at(-1).after, "cur-2");
      assert.equal(nextBtn(), nextButton);
      assert.equal(nextButton.props.disabled, false);
      assert.equal(nextButton.props["aria-disabled"], true);
      assert.equal(globalThis.document.activeElement, nextButton);
      assert.equal(statusNode.text().trim(), "Đang tải danh sách vị trí…");

      nextButton.props.onClick();
      await view.flush();
      assert.equal(queries.length, 2);

      gate2.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([pos2], "cur-3"),
      });
      await view.waitFor(
        () =>
          view.text().includes("Vị trí 2") &&
          nextBtn().props["aria-disabled"] === undefined,
      );
      assert.equal(findStatus(), statusNode);
      assert.equal(statusNode.text().trim(), "Trang 2: 1 vị trí");
      assert.equal(globalThis.document.activeElement, nextButton);

      const gate3 = queueGate();
      nextButton.props.onClick();
      await view.flush();
      assert.equal(queries.length, 3);
      assert.equal(queries.at(-1).after, "cur-3");

      gate3.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([pos3], null),
      });
      await view.waitFor(() => view.text().includes("Vị trí 3"));
      assert.equal(findStatus(), statusNode);
      assert.equal(statusNode.text().trim(), "Trang 3: 1 vị trí");
      assert.equal(nextBtn().props.disabled, true);
      assert.equal(nextBtn().props["aria-disabled"], undefined);

      const prevButton = prevBtn();
      prevButton.focus();
      const gateBack2 = queueGate();
      prevButton.props.onClick();
      await view.flush();
      assert.equal(queries.length, 4);
      assert.equal(queries.at(-1).after, "cur-2");
      assert.equal(prevButton.props.disabled, false);
      assert.equal(prevButton.props["aria-disabled"], true);
      assert.equal(globalThis.document.activeElement, prevButton);

      prevButton.props.onClick();
      await view.flush();
      assert.equal(queries.length, 4);

      gateBack2.resolve({
        response: { ok: true, status: 200 },
        data: positionsPage([pos2], "cur-3"),
      });
      await view.waitFor(
        () =>
          view.text().includes("Vị trí 2") &&
          prevBtn().props["aria-disabled"] === undefined,
      );
      assert.equal(findStatus(), statusNode);
      assert.equal(statusNode.text().trim(), "Trang 2: 1 vị trí");
      assert.equal(globalThis.document.activeElement, prevButton);

      searchInput().props.onChange({ target: { value: "Không khớp" } });
      await view.flush();
      searchForm().props.onSubmit({ preventDefault() {} });
      await view.flush();
      await view.waitFor(() =>
        view.text().includes("Không tìm thấy vị trí phù hợp."),
      );
      const clearBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Xóa từ khóa",
      );
      assert.ok(clearBtn);
      clearBtn.focus();
      clearBtn.props.onClick();
      await view.flush();
      assert.equal(globalThis.document.activeElement, searchInput());
      await view.waitFor(() => view.text().includes("Vị trí 1"));
      assert.equal(globalThis.document.activeElement, searchInput());
      assert.equal(statusNode.text().trim(), "Trang 1: 1 vị trí");
    } finally {
      for (const gate of gates) {
        gate.resolve({
          response: { ok: true, status: 200 },
          data: positionsPage([], null),
        });
      }
      view.unmount();
      session.clear();
    }
  }
});

test("IntakePositionDialog does not silently switch to the remaining ready position after pause when the picked position is gone", async () => {
  const posA = samplePosition({
    id: "pos-a",
    company_id: "comp-a",
    company_name: "Công ty A",
    title: "Kỹ sư Backend",
  });
  const posB = samplePosition({
    id: "pos-b",
    company_id: "comp-b",
    company_name: "Công ty B",
    title: "Kỹ sư Backend",
  });
  let currentItems = [posA, posB];
  const selected = [];
  const { session } = makeSessionAndAccess(
    ["position.read"],
    async (apiPath) => {
      if (apiPath === "/staff/v1/positions") {
        return {
          response: { ok: true, status: 200 },
          data: positionsPage(currentItems, null),
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  );

  const baseProps = {
    session,
    blocked: false,
    accessFailed: false,
    onClose: noop,
    onSelect: (pos) => {
      selected.push(pos);
    },
    onOpenPositions: noop,
  };
  const view = mount(IntakePositionDialog, baseProps);
  const radios = () => view.findAll((n) => n.props.role === "radio");
  const continueBtn = () =>
    view.find((n) => n.type === "button" && n.text().trim() === "Tiếp tục");
  try {
    await view.waitFor(() => radios().length === 2);
    assert.equal(continueBtn().props.disabled, true);

    radios()[1].props.onClick();
    await view.flush();
    assert.equal(radios()[1].props["aria-checked"], true);
    assert.equal(continueBtn().props.disabled, false);

    // Pause while P2 is still available -> unpause keeps P2 selected without warning.
    view.rerender({ ...baseProps, blocked: true });
    await view.flush();
    assert.ok(view.text().includes("Đang giữ bộ lọc và vị trí đã chọn."));
    view.rerender({ ...baseProps, blocked: false });
    await view.waitFor(
      () =>
        radios().length === 2 &&
        !view.text().includes("Đang tải danh sách vị trí"),
    );
    assert.equal(radios()[1].props["aria-checked"], true);
    assert.equal(continueBtn().props.disabled, false);
    assert.equal(
      view.text().includes("Vị trí đã chọn không còn nhận CV."),
      false,
    );

    // Pause again and archive P2 -> unpause leaves P1 unselected and disables Tiếp tục.
    view.rerender({ ...baseProps, accessFailed: true });
    await view.flush();
    currentItems = [posA];
    view.rerender({ ...baseProps, accessFailed: false });
    await view.waitFor(
      () =>
        radios().length === 1 &&
        !view.text().includes("Đang tải danh sách vị trí"),
    );

    assert.equal(radios()[0].props["aria-checked"], false);
    assert.equal(continueBtn().props.disabled, true);
    assert.ok(
      view
        .text()
        .includes(
          "Vị trí đã chọn không còn nhận CV. Chọn một vị trí khác để tiếp tục.",
        ),
    );

    // Explicitly selecting P1 clears the notice and enables Tiếp tục.
    radios()[0].props.onClick();
    await view.flush();
    assert.equal(radios()[0].props["aria-checked"], true);
    assert.equal(continueBtn().props.disabled, false);
    assert.equal(
      view.text().includes("Vị trí đã chọn không còn nhận CV."),
      false,
    );
    continueBtn().props.onClick();
    assert.deepEqual(selected, [{ id: "pos-a", title: "Kỹ sư Backend" }]);
  } finally {
    view.unmount();
    session.clear();
  }
});

test("IntakePositionDialog hides stale page data when paused mid-pagination or mid-search instead of showing wrong page numbers or false empty notices", async () => {
  const pos1 = samplePosition({ id: "pos-1", title: "Vị trí Trang 1" });
  const pos2 = samplePosition({ id: "pos-2", title: "Vị trí Trang 2" });

  // Part 1: Paused mid-pagination hides page 1 items and false "Trang 2: 1 vị trí", while settled pause keeps page 2.
  {
    const gates = [];
    let pendingGate = null;
    const queueGate = () => {
      const gate = deferred();
      gates.push(gate);
      pendingGate = gate;
      return gate;
    };
    const { session } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath, options) => {
        if (apiPath === "/staff/v1/positions") {
          const query = options?.params?.query ?? {};
          if (pendingGate !== null) {
            const gate = pendingGate;
            pendingGate = null;
            return gate.promise;
          }
          if (query.after === "cur-2") {
            return {
              response: { ok: true, status: 200 },
              data: positionsPage([pos2], null),
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([pos1], "cur-2"),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const baseProps = {
      session,
      blocked: false,
      accessFailed: false,
      onClose: noop,
      onSelect: noop,
      onOpenPositions: noop,
    };
    const view = mount(IntakePositionDialog, baseProps);
    const statusNode = () =>
      view.find((n) => n.type === "p" && n.props.role === "status");
    const nextBtn = () =>
      view.find((n) => n.type === "button" && n.text().trim() === "Trang tiếp");
    const prevBtn = () =>
      view.find(
        (n) => n.type === "button" && n.text().trim() === "Trang trước",
      );
    try {
      await view.waitFor(
        () =>
          view.text().includes("Vị trí Trang 1") &&
          statusNode()?.text().trim() === "Trang 1: 1 vị trí",
      );
      queueGate();
      nextBtn().props.onClick();
      await view.flush();
      assert.equal(statusNode().text().trim(), "Đang tải danh sách vị trí…");

      view.rerender({ ...baseProps, blocked: true });
      await view.flush();
      assert.equal(view.text().includes("Vị trí Trang 1"), false);
      assert.equal(view.text().includes("Trang 2: 1 vị trí"), false);
      assert.equal(statusNode().text().trim(), "");
      assert.equal(
        view.text().includes("Chưa có vị trí nào nhận được CV."),
        false,
      );

      view.rerender({ ...baseProps, blocked: false });
      await view.waitFor(
        () =>
          view.text().includes("Vị trí Trang 2") &&
          statusNode()?.text().trim() === "Trang 2: 1 vị trí",
      );
      assert.equal(prevBtn().props.disabled, false);

      // Pausing after page 2 has settled keeps page 2 visible under the banner.
      view.rerender({ ...baseProps, blocked: true });
      await view.flush();
      assert.ok(view.text().includes("Vị trí Trang 2"));
      assert.equal(statusNode().text().trim(), "Trang 2: 1 vị trí");
    } finally {
      for (const gate of gates) {
        gate.resolve({
          response: { ok: true, status: 200 },
          data: positionsPage([], null),
        });
      }
      view.unmount();
      session.clear();
    }
  }

  // Part 2: Paused mid-clear or mid-search after an empty search never shows false no-ready or empty-search notices.
  {
    const gates = [];
    let pendingGate = null;
    const queueGate = () => {
      const gate = deferred();
      gates.push(gate);
      pendingGate = gate;
      return gate;
    };
    const { session } = makeSessionAndAccess(
      ["position.read"],
      async (apiPath, options) => {
        if (apiPath === "/staff/v1/positions") {
          const query = options?.params?.query ?? {};
          if (pendingGate !== null) {
            const gate = pendingGate;
            pendingGate = null;
            return gate.promise;
          }
          if (query.q === "Không khớp") {
            return {
              response: { ok: true, status: 200 },
              data: positionsPage([], null),
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: positionsPage([pos1], null),
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    );
    const baseProps = {
      session,
      blocked: false,
      accessFailed: false,
      onClose: noop,
      onSelect: noop,
      onOpenPositions: noop,
    };
    const view = mount(IntakePositionDialog, baseProps);
    const searchInput = () =>
      view.find((n) => n.type === "input" && n.props.type === "search");
    const searchForm = () => view.find((n) => n.type === "form");
    try {
      await view.waitFor(() => view.text().includes("Vị trí Trang 1"));

      // Empty search -> Xóa từ khóa -> paused mid-flight must not show Chưa có vị trí nào nhận được CV.
      searchInput().props.onChange({ target: { value: "Không khớp" } });
      await view.flush();
      searchForm().props.onSubmit({ preventDefault() {} });
      await view.waitFor(() =>
        view.text().includes("Không tìm thấy vị trí phù hợp."),
      );

      queueGate();
      view
        .find((n) => n.type === "button" && n.text().trim() === "Xóa từ khóa")
        .props.onClick();
      await view.flush();
      view.rerender({ ...baseProps, accessFailed: true });
      await view.flush();

      assert.equal(
        view.text().includes("Chưa có vị trí nào nhận được CV."),
        false,
      );
      assert.equal(
        view.text().includes("Không tìm thấy vị trí phù hợp."),
        false,
      );
      assert.equal(view.text().includes("Trang 1: 0 vị trí"), false);

      view.rerender({ ...baseProps, accessFailed: false });
      await view.waitFor(() => view.text().includes("Vị trí Trang 1"));

      // Empty search -> new keyword -> paused mid-flight must not show Không tìm thấy vị trí phù hợp.
      searchInput().props.onChange({ target: { value: "Không khớp" } });
      await view.flush();
      searchForm().props.onSubmit({ preventDefault() {} });
      await view.waitFor(() =>
        view.text().includes("Không tìm thấy vị trí phù hợp."),
      );

      searchInput().props.onChange({ target: { value: "Trang 1" } });
      await view.flush();
      queueGate();
      searchForm().props.onSubmit({ preventDefault() {} });
      await view.flush();
      view.rerender({ ...baseProps, blocked: true });
      await view.flush();

      assert.equal(
        view.text().includes("Không tìm thấy vị trí phù hợp."),
        false,
      );
      assert.equal(view.text().includes("Trang 1: 0 vị trí"), false);

      view.rerender({ ...baseProps, blocked: false });
      await view.waitFor(() => view.text().includes("Vị trí Trang 1"));
    } finally {
      for (const gate of gates) {
        gate.resolve({
          response: { ok: true, status: 200 },
          data: positionsPage([], null),
        });
      }
      view.unmount();
      session.clear();
    }
  }
});

test("IntakePositionDialog distinguishes a position shifted to another page from one that no longer accepts CVs after pause", async () => {
  const posNew = samplePosition({ id: "pos-new", title: "Kỹ sư Mới Tạo" });
  const pos1 = samplePosition({ id: "pos-1", title: "Kỹ sư Trang 1 Đầu" });
  const pos2 = samplePosition({ id: "pos-2", title: "Kỹ sư Cuối Trang 1" });
  const pos3 = samplePosition({ id: "pos-3", title: "Kỹ sư Trang 2 Đầu" });
  const pos4 = samplePosition({ id: "pos-4", title: "Kỹ sư Trang 2 Cuối" });

  let page1Items = [pos1, pos2];
  let page2Items = [pos3, pos4];
  const { session } = makeSessionAndAccess(
    ["position.read"],
    async (apiPath, options) => {
      if (apiPath === "/staff/v1/positions") {
        const query = options?.params?.query ?? {};
        if (query.after === "cur-2") {
          return {
            response: { ok: true, status: 200 },
            data: positionsPage(page2Items, null),
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: positionsPage(page1Items, "cur-2"),
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  );

  const baseProps = {
    session,
    blocked: false,
    accessFailed: false,
    onClose: noop,
    onSelect: noop,
    onOpenPositions: noop,
  };
  const view = mount(IntakePositionDialog, baseProps);
  const radios = () => view.findAll((n) => n.props.role === "radio");
  const radioByTitle = (title) =>
    view.find((n) => n.props.role === "radio" && n.text().includes(title));
  const continueBtn = () =>
    view.find((n) => n.type === "button" && n.text().trim() === "Tiếp tục");
  const nextBtn = () =>
    view.find((n) => n.type === "button" && n.text().trim() === "Trang tiếp");
  try {
    // 1. Page 1 picked item pushed to Page 2 during pause -> reports "không còn ở trang hiện tại", not "không còn nhận CV".
    await view.waitFor(
      () =>
        radioByTitle("Kỹ sư Cuối Trang 1") !== null &&
        !view.text().includes("Đang tải danh sách vị trí"),
    );
    radioByTitle("Kỹ sư Cuối Trang 1").props.onClick();
    await view.flush();
    assert.equal(
      radioByTitle("Kỹ sư Cuối Trang 1")?.props["aria-checked"],
      true,
    );
    assert.equal(continueBtn().props.disabled, false);

    view.rerender({ ...baseProps, accessFailed: true });
    await view.flush();
    page1Items = [posNew, pos1];
    view.rerender({ ...baseProps, accessFailed: false });
    await view.waitFor(
      () =>
        radioByTitle("Kỹ sư Mới Tạo") !== null &&
        !view.text().includes("Đang tải danh sách vị trí"),
    );
    assert.equal(continueBtn().props.disabled, true);
    assert.equal(
      radios().some((radio) => radio.props["aria-checked"] === true),
      false,
    );
    assert.ok(
      view
        .text()
        .includes(
          "Vị trí đã chọn không còn ở trang hiện tại. Tìm theo tên hoặc chọn vị trí khác để tiếp tục.",
        ),
    );
    assert.equal(
      view.text().includes("Vị trí đã chọn không còn nhận CV."),
      false,
    );

    // 2. Multi-page list where picked item stays on Page 1 but becomes unready -> still reports "không còn nhận CV".
    radioByTitle("Kỹ sư Mới Tạo").props.onClick();
    await view.flush();
    assert.equal(radioByTitle("Kỹ sư Mới Tạo")?.props["aria-checked"], true);
    assert.equal(continueBtn().props.disabled, false);

    view.rerender({ ...baseProps, blocked: true });
    await view.flush();
    page1Items = [
      samplePosition({ ...posNew, readiness: { rubric_id: null } }),
      pos1,
    ];
    view.rerender({ ...baseProps, blocked: false });
    await view.waitFor(
      () =>
        view.text().includes("Chưa nhận được CV") &&
        !view.text().includes("Đang tải danh sách vị trí"),
    );
    assert.equal(continueBtn().props.disabled, true);
    assert.ok(
      view
        .text()
        .includes(
          "Vị trí đã chọn không còn nhận CV. Chọn một vị trí khác để tiếp tục.",
        ),
    );
    assert.equal(
      view.text().includes("Vị trí đã chọn không còn ở trang hiện tại."),
      false,
    );

    // 3. Page 2 (hasPrevious === true, hasNext === false) picked item shifts off page -> reports "không còn ở trang hiện tại".
    nextBtn().props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        radioByTitle("Kỹ sư Trang 2 Đầu") !== null &&
        !view.text().includes("Đang tải danh sách vị trí"),
    );
    radioByTitle("Kỹ sư Trang 2 Đầu").props.onClick();
    await view.flush();
    assert.equal(
      radioByTitle("Kỹ sư Trang 2 Đầu")?.props["aria-checked"],
      true,
    );
    assert.equal(continueBtn().props.disabled, false);

    view.rerender({ ...baseProps, blocked: true });
    await view.flush();
    page2Items = [pos4];
    view.rerender({ ...baseProps, blocked: false });
    await view.waitFor(
      () =>
        radios().length === 1 &&
        !view.text().includes("Đang tải danh sách vị trí"),
    );
    assert.equal(continueBtn().props.disabled, true);
    assert.ok(
      view
        .text()
        .includes(
          "Vị trí đã chọn không còn ở trang hiện tại. Tìm theo tên hoặc chọn vị trí khác để tiếp tục.",
        ),
    );
    assert.equal(
      view.text().includes("Vị trí đã chọn không còn nhận CV."),
      false,
    );
  } finally {
    view.unmount();
    session.clear();
  }
});
