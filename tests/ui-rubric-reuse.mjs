import assert from "node:assert/strict";
import test from "node:test";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const TEST_CONFIG = {
  profile: "test",
  realm_key: "synthetic-positions-screens",
  execution_mode: "standalone",
  api_origin: "http://127.0.0.1:1",
  request_timeout_ms: 1000,
  company_ui: { session_recheck_ms: 60_000 },
  document_upload: { progress_interval_ms: 1000 },
  screening: { max_files_per_batch: 20 },
};

globalThis.__CLIENT_CONFIGURATION__ = TEST_CONFIG;

const h = HarnessReact.createElement;
const noop = () => {};

const { MemorySessionState } = loadTsxModule(
  "packages/api-client/src/session.ts",
);
const { staffAuthorityKey } = loadTsxModule(
  "packages/api-client/src/company.ts",
);
const { reusedKeys, withCriterionKeys } = loadTsxModule(
  "apps/desktop/src/positions/criterion-key.ts",
);
const { DEFAULT_ENGINE, DEFAULT_POLICY } = loadTsxModule(
  "apps/desktop/src/positions/rubric-policy.ts",
);
const { reusedDefinition } = loadTsxModule(
  "apps/desktop/src/positions/rubric-reuse.ts",
);
const { REUSED_NOTICE_ID, RubricReuse } = loadTsxModule(
  "apps/desktop/src/positions/rubric-reuse-dialog.tsx",
);
const { ReusedRubricNotice } = loadTsxModule(
  "apps/desktop/src/positions/rubric-reuse-notice.tsx",
);
const { usePositionDraft } = loadTsxModule(
  "apps/desktop/src/positions/use-position-draft.ts",
);
const { usePositionCommandRunner } = loadTsxModule(
  "apps/desktop/src/positions/use-position-command-runner.ts",
);
const { RubricTab } = loadTsxModule(
  "apps/desktop/src/positions/rubric-tab.tsx",
);
const { blankDefinition } = loadTsxModule(
  "apps/desktop/src/positions/workspace-store.ts",
);

const SAMPLE_BOUNDS = {
  text_characters: 2000,
  decimal_characters: 12,
  criteria_limit: 20,
  source_limit: 32,
  interval_limit: 10,
};

function makeLevels(prefix, withDuration = false) {
  return [1, 2, 3, 4, 5].map((level) => ({
    level,
    description: `${prefix} mức ${String(level)}`,
    duration: withDuration
      ? {
          unit: "months",
          lower: String((level - 1) * 12),
          upper: level === 5 ? null : String(level * 12),
          lower_closed: true,
          upper_closed: false,
        }
      : null,
  }));
}

function makeCriterion(overrides = {}) {
  return {
    key: "python_backend",
    title: "Kinh nghiệm Python",
    description: "Phát triển dịch vụ Python.",
    feature_kind: "job_requirement",
    weight: "60",
    levels: makeLevels("Python"),
    evidence_requirement: "Dự án Python cụ thể.",
    source_ids: ["src-old"],
    mandatory: null,
    ...overrides,
  };
}

function makeDefinition(overrides = {}) {
  return {
    title: "Tiêu chí An Phát (mẫu)",
    jd_id: "jd-old",
    calculation: "ordinal-1-5-unknown-v1",
    unknown:
      "positive_weight_blocks_total_zero_weight_ignored_mandatory_separate",
    rounding: "half_up_once_two_decimal_places",
    criteria: [
      makeCriterion({
        key: "python_backend",
        title: "Kinh nghiệm Python",
        weight: "60",
        levels: makeLevels("Python", true),
        mandatory: { kind: "minimum_level", level: 3 },
      }),
      makeCriterion({
        key: "postgres",
        title: "Kỹ năng PostgreSQL",
        description: "Tối ưu truy vấn SQL.",
        weight: "40",
        levels: makeLevels("SQL"),
        mandatory: null,
      }),
    ],
    policy: structuredClone(DEFAULT_POLICY),
    declared_engine: {
      profile_reference: "may-cu",
      rating_contract: "ordinal-1-5-unknown-v1",
      execution_state: "unqualified",
    },
    ...overrides,
  };
}

function makeSource(id, status = "approved") {
  return {
    id,
    position_id: "pos-1",
    version: 1,
    status,
    title: `Nguồn ${id}`,
    content: "Nội dung nguồn mẫu.",
    provenance: "Nội bộ",
    license: "Nội bộ",
    previous_id: null,
    author_id: "user-1",
    approved_by: status === "approved" ? "user-2" : null,
    created_at: "2026-12-01T09:00:00Z",
    definition_digest: `digest-${id}`,
  };
}

function makeRubric(overrides = {}) {
  return {
    id: "rub-1",
    position_id: "pos-2",
    version: 1,
    status: "approved",
    definition: makeDefinition(),
    quality: {
      weight_total: "100",
      approval_ready: true,
      execution_ready: false,
      issues: [],
    },
    previous_id: null,
    author_id: "user-1",
    approved_by: "user-2",
    created_at: "2026-12-01T10:00:00Z",
    definition_digest: "rub-digest-1",
    reviewed_warnings: [],
    policy_id: "pol-1",
    engine_binding_id: null,
    execution_state: "unqualified",
    ...overrides,
  };
}

function makePosition(overrides = {}) {
  return {
    id: "pos-1",
    company_id: "comp-1",
    title: "Kỹ sư Backend (mẫu)",
    revision: 2,
    archived_at: null,
    current_jd_id: "jd-new",
    readiness: {
      authored_requirements: "approved",
      rubric_id: null,
      recommendation_policy_id: null,
      rating_contract: "ordinal-1-5-unknown-v1",
      rubric_binding: "unbound",
      ai_execution: "unavailable",
      total_out_of_5: null,
    },
    ...overrides,
  };
}

function makeCompany(id, name, archivedAt = null) {
  return {
    id,
    name,
    office_location: null,
    contact_email: null,
    contact_phone: null,
    recruiter_owner_id: null,
    revision: 1,
    archived_at: archivedAt,
  };
}

function makeRealSession() {
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "synthetic-recruiter",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
  };
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "synthetic-rubric-reuse",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  session.accept(session.ticket(), {
    token: "synthetic-token",
    identity,
  });
  return session;
}

function makeFakeSession(handler) {
  const requests = [];
  let current = true;
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "synthetic-recruiter",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
  };
  const session = {
    context: {
      instanceId: identity.instance_id,
      realmKey: "synthetic-rubric-reuse",
      mode: "standalone",
      origin: "http://127.0.0.1:1",
    },
    identity: () => (current ? identity : null),
    ticket: () => ({ generation: 1 }),
    isCurrent: () => current,
    subscribe: () => () => {},
    expire() {
      current = false;
    },
    client: () => ({
      GET: async (apiPath, options = {}) => {
        requests.push({ path: apiPath, params: options.params });
        return handler(apiPath, options);
      },
    }),
  };
  return { session, requests };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function settle(view) {
  for (let i = 0; i < 6; i += 1) {
    await view.flush();
  }
}

test("a copied criterion keeps its key unless this position has used it", () => {
  assert.deepEqual(reusedKeys(["python", "sql"], new Set()), ["python", "sql"]);
  assert.deepEqual(
    reusedKeys(
      ["python_backend", "postgres"],
      new Set(["python_backend", "python_backend_2"]),
    ),
    ["python_backend_3", "postgres"],
  );
});

test("a new key never takes the key of another copied criterion", () => {
  assert.deepEqual(reusedKeys(["sql", "sql_2"], new Set(["sql"])), [
    "sql_3",
    "sql_2",
  ]);
});

test("a new key stays within 64 characters", () => {
  const full = "a".repeat(64);
  assert.deepEqual(reusedKeys([full], new Set([full])), [
    `${"a".repeat(62)}_2`,
  ]);
  const withUnderscore = `${"a".repeat(61)}_bb`;
  assert.equal(withUnderscore.length, 64);
  assert.deepEqual(reusedKeys([withUnderscore], new Set([withUnderscore])), [
    `${"a".repeat(61)}_2`,
  ]);
});

test("only the criteria and the policy cross to the other position", () => {
  const source = makeDefinition();
  source.criteria[0].client_note = "riêng";

  const result = reusedDefinition(source, {
    positionTitle: "Kế toán",
    jdId: "jd-new",
    rubrics: [],
    sources: [makeSource("src-1", "approved"), makeSource("src-2", "draft")],
  });

  assert.equal(result.title, "Bộ tiêu chí Kế toán");
  assert.equal(result.jd_id, "jd-new");
  assert.deepEqual(result.declared_engine, DEFAULT_ENGINE);
  assert.deepEqual(
    result.criteria.map((criterion) => criterion.source_ids),
    [["src-1"], ["src-1"]],
  );
  assert.deepEqual(
    result.criteria.map((criterion) => criterion.weight),
    ["60", "40"],
  );
  assert.deepEqual(result.criteria[0].levels, source.criteria[0].levels);
  assert.deepEqual(result.criteria[0].mandatory, source.criteria[0].mandatory);
  assert.deepEqual(result.policy, source.policy);

  const serialized = JSON.stringify(result);
  for (const leaked of [
    "An Phát",
    "jd-old",
    "src-old",
    "may-cu",
    "client_note",
  ]) {
    assert.equal(
      serialized.includes(leaked),
      false,
      `copied definition must not contain ${leaked}`,
    );
  }
});

test("the position keeps its own title and declared engine", () => {
  const v1 = makeRubric({
    id: "r-v1",
    version: 1,
    status: "draft",
    definition: makeDefinition({
      title: "Bản nháp đầu",
      jd_id: "jd-new",
      criteria: [makeCriterion({ key: "python_backend", weight: "100" })],
    }),
  });
  const v2 = makeRubric({
    id: "r-v2",
    version: 2,
    status: "approved",
    definition: makeDefinition({
      title: "Bộ riêng",
      jd_id: "jd-new",
      criteria: [makeCriterion({ key: "other_skill", weight: "100" })],
      declared_engine: {
        profile_reference: "m2-v14",
        rating_contract: "ordinal-1-5-unknown-v1",
        execution_state: "unqualified",
      },
    }),
  });

  const result = reusedDefinition(makeDefinition(), {
    positionTitle: "Kế toán",
    jdId: "jd-new",
    rubrics: [v1, v2],
    sources: [makeSource("src-1", "approved")],
  });

  assert.equal(result.title, "Bộ riêng");
  assert.equal(result.declared_engine.profile_reference, "m2-v14");
  assert.equal(result.criteria[0].key, "python_backend_2");
});

test("the copy shares nothing with the approved rubric", () => {
  const source = makeDefinition();
  const snapshot = structuredClone(source);
  const result = reusedDefinition(source, {
    positionTitle: "Kế toán",
    jdId: "jd-new",
    rubrics: [],
    sources: [makeSource("src-1", "approved")],
  });

  result.criteria[0].levels[0].description = "Đã sửa riêng";
  result.criteria[0].source_ids.push("src-extra");
  result.policy.intervals[0].lower = "1.5";
  assert.deepEqual(source, snapshot);
});

test("the dialog opens on this company, leaves out the open position and offers only current approved rubrics", async () => {
  const openPos = makePosition({ id: "pos-1", title: "Vị trí đang mở (mẫu)" });
  const pos2 = makePosition({
    id: "pos-2",
    title: "Kỹ sư dữ liệu (mẫu)",
    readiness: { ...openPos.readiness, rubric_id: "rub-2" },
  });
  const pos3 = makePosition({
    id: "pos-3",
    title: "Chưa có tiêu chí (mẫu)",
    readiness: { ...openPos.readiness, rubric_id: null },
  });
  const pos4 = makePosition({
    id: "pos-4",
    title: "Vị trí cũ đã lưu trữ (mẫu)",
    archived_at: "2026-11-01T00:00:00Z",
    readiness: { ...openPos.readiness, rubric_id: "rub-4" },
  });

  const { session, requests } = makeFakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/companies") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [makeCompany("comp-1", "Công ty A (mẫu)")],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    if (apiPath === "/staff/v1/companies/{company_id}/positions") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [openPos, pos2, pos3, pos4],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });

  const view = mount(RubricReuse, {
    session,
    companyId: "comp-1",
    position: openPos,
    rubricDirty: false,
    disabled: false,
    onReuse: noop,
  });
  try {
    const opener = view.find(
      (n) =>
        n.type === "button" &&
        n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
    );
    assert.ok(opener);
    opener.focus();
    opener.props.onClick();
    await view.waitFor(() => view.text().includes("Kỹ sư dữ liệu (mẫu)"));

    const dialog = view.find((n) => n.props?.role === "dialog");
    assert.ok(dialog);
    const openPosBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Vị trí đang mở (mẫu)"),
    );
    assert.equal(openPosBtn, null);

    const pos3Btn = view.find(
      (n) => n.type === "button" && n.text().includes("Chưa có tiêu chí (mẫu)"),
    );
    assert.ok(pos3Btn);
    assert.equal(pos3Btn.props.disabled, true);
    assert.ok(pos3Btn.text().includes("Chưa có bộ tiêu chí hiện hành"));

    const pos4Btn = view.find(
      (n) =>
        n.type === "button" && n.text().includes("Vị trí cũ đã lưu trữ (mẫu)"),
    );
    assert.ok(pos4Btn);
    assert.equal(pos4Btn.props.disabled, false);
    assert.ok(pos4Btn.text().includes("Đã lưu trữ"));

    const companiesReq = requests.find((r) => r.path === "/staff/v1/companies");
    const positionsReq = requests.find(
      (r) => r.path === "/staff/v1/companies/{company_id}/positions",
    );
    assert.equal(companiesReq.params.query.include_archived, true);
    assert.equal(positionsReq.params.query.include_archived, true);

    // Closing without applying restores focus to the opener button.
    view
      .find((n) => n.type === "button" && n.text() === "Đóng")
      .props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.props?.role === "dialog"),
      null,
    );
    assert.equal(globalThis.document.activeElement, opener);
  } finally {
    view.unmount();
  }
});

test("the chosen rubric is read by its id and handed over once, and never asks for sources or JD", async () => {
  const openPos = makePosition({ id: "pos-1" });
  const posB = makePosition({
    id: "pos-b",
    company_id: "comp-2",
    title: "Kế toán (mẫu)",
    readiness: { ...openPos.readiness, rubric_id: "rub-b" },
  });
  const rubB = makeRubric({
    id: "rub-b",
    position_id: "pos-b",
    version: 3,
    definition: makeDefinition({
      title: "Bộ tiêu chí Công ty B (mẫu)",
      criteria: [
        makeCriterion({
          key: "accounting",
          title: "Kế toán tổng hợp",
          description: "Lập báo cáo tài chính.",
          weight: "100",
          mandatory: { kind: "minimum_level", level: 3 },
        }),
      ],
    }),
  });
  const rubGate = deferred();
  const { session, requests } = makeFakeSession(async (apiPath, options) => {
    if (apiPath === "/staff/v1/companies") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [
            makeCompany("comp-1", "Công ty A (mẫu)"),
            makeCompany("comp-2", "Công ty B (mẫu)"),
          ],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    if (apiPath === "/staff/v1/companies/{company_id}/positions") {
      const items = options.params.path.company_id === "comp-2" ? [posB] : [];
      return {
        response: { ok: true, status: 200 },
        data: {
          items,
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    if (
      apiPath ===
      "/staff/v1/companies/{company_id}/positions/{position_id}/rubric-definitions/{rubric_id}"
    ) {
      return rubGate.promise;
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });

  const reusedCalls = [];
  const view = mount(RubricReuse, {
    session,
    companyId: "comp-1",
    position: openPos,
    rubricDirty: false,
    disabled: false,
    onReuse: (rubric, from) => {
      reusedCalls.push({ rubric, from });
    },
  });
  const prevGetById = globalThis.document.getElementById;
  let noticeFocused = false;
  const fakeNotice = Object.assign(
    Object.create(globalThis.HTMLElement.prototype),
    {
      focus() {
        noticeFocused = true;
        globalThis.document.activeElement = fakeNotice;
      },
    },
  );
  globalThis.document.getElementById = (id) =>
    id === REUSED_NOTICE_ID ? fakeNotice : null;
  try {
    const opener = view.find(
      (n) =>
        n.type === "button" &&
        n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
    );
    opener.focus();
    opener.props.onClick();
    await view.waitFor(() => view.text().includes("Công ty B (mẫu)"));

    view
      .find((n) => n.type === "button" && n.text().includes("Công ty B (mẫu)"))
      .props.onClick();
    await view.waitFor(() => view.text().includes("Kế toán (mẫu)"));

    view
      .find((n) => n.type === "button" && n.text().includes("Kế toán (mẫu)"))
      .props.onClick();
    await view.flush();

    const applyBtn = () =>
      view.find((n) => n.type === "button" && n.text() === "Đưa vào biểu mẫu");
    assert.equal(applyBtn().props.disabled, true);

    const lastReq = requests.at(-1);
    assert.ok(lastReq.path.endsWith("/rubric-definitions/{rubric_id}"));
    assert.deepEqual(lastReq.params.path, {
      company_id: "comp-2",
      position_id: "pos-b",
      rubric_id: "rub-b",
    });

    rubGate.resolve({ response: { ok: true, status: 200 }, data: rubB });
    await view.waitFor(() => applyBtn().props.disabled === false);
    assert.ok(
      view
        .text()
        .includes(
          "Bộ này của công ty khác: đọc lại từng tiêu chí và bỏ tên khách hàng cũ trước khi duyệt.",
        ),
    );

    applyBtn().props.onClick();
    await view.flush();

    assert.equal(reusedCalls.length, 1);
    assert.deepEqual(reusedCalls[0].rubric, rubB);
    assert.deepEqual(reusedCalls[0].from, {
      companyName: "Công ty B (mẫu)",
      positionTitle: "Kế toán (mẫu)",
      version: 3,
    });
    assert.equal(
      view.find((n) => n.props?.role === "dialog"),
      null,
    );
    assert.equal(noticeFocused, true);
    assert.equal(globalThis.document.activeElement, fakeNotice);

    for (const req of requests) {
      assert.equal(req.path.includes("job-source-versions"), false);
      assert.equal(req.path.includes("jd-versions"), false);
    }
  } finally {
    globalThis.document.getElementById = prevGetById;
    view.unmount();
  }
});

test("a position of the same company carries no company name", async () => {
  const openPos = makePosition({ id: "pos-1" });
  const pos2 = makePosition({
    id: "pos-2",
    title: "Kiểm thử (mẫu)",
    readiness: { ...openPos.readiness, rubric_id: "rub-2" },
  });
  const rub2 = makeRubric({ id: "rub-2", position_id: "pos-2", version: 2 });
  const { session } = makeFakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/companies") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [makeCompany("comp-1", "Công ty A (mẫu)")],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    if (apiPath === "/staff/v1/companies/{company_id}/positions") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [openPos, pos2],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    return { response: { ok: true, status: 200 }, data: rub2 };
  });

  const reusedCalls = [];
  const view = mount(RubricReuse, {
    session,
    companyId: "comp-1",
    position: openPos,
    rubricDirty: false,
    disabled: false,
    onReuse: (rubric, from) => {
      reusedCalls.push({ rubric, from });
    },
  });
  try {
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("Kiểm thử (mẫu)"));
    view
      .find((n) => n.type === "button" && n.text().includes("Kiểm thử (mẫu)"))
      .props.onClick();
    await view.waitFor(() => view.text().includes("Kinh nghiệm Python"));
    assert.equal(view.text().includes("Bộ này của công ty khác:"), false);

    view
      .find((n) => n.type === "button" && n.text() === "Đưa vào biểu mẫu")
      .props.onClick();
    await view.flush();
    assert.equal(reusedCalls.length, 1);
    assert.deepEqual(reusedCalls[0].from, {
      companyName: null,
      positionTitle: "Kiểm thử (mẫu)",
      version: 2,
    });
  } finally {
    view.unmount();
  }
});

test("a slow answer for an earlier position is ignored", async () => {
  const openPos = makePosition({ id: "pos-1" });
  const pos2 = makePosition({
    id: "pos-2",
    title: "Vị trí hai (mẫu)",
    readiness: { ...openPos.readiness, rubric_id: "rub-2" },
  });
  const pos4 = makePosition({
    id: "pos-4",
    title: "Vị trí bốn (mẫu)",
    readiness: { ...openPos.readiness, rubric_id: "rub-4" },
  });
  const rub2 = makeRubric({
    id: "rub-2",
    position_id: "pos-2",
    definition: makeDefinition({
      criteria: [makeCriterion({ key: "old_k", title: "Tiêu chí chậm (mẫu)" })],
    }),
  });
  const rub4 = makeRubric({
    id: "rub-4",
    position_id: "pos-4",
    definition: makeDefinition({
      criteria: [makeCriterion({ key: "new_k", title: "Tiêu chí mới (mẫu)" })],
    }),
  });
  const slowGate = deferred();
  const fastGate = deferred();
  const { session } = makeFakeSession(async (apiPath, options) => {
    if (apiPath === "/staff/v1/companies") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [makeCompany("comp-1", "Công ty A (mẫu)")],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    if (apiPath === "/staff/v1/companies/{company_id}/positions") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [pos2, pos4],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    if (options.params.path.rubric_id === "rub-2") return slowGate.promise;
    return fastGate.promise;
  });

  const view = mount(RubricReuse, {
    session,
    companyId: "comp-1",
    position: openPos,
    rubricDirty: false,
    disabled: false,
    onReuse: noop,
  });
  try {
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("Vị trí bốn (mẫu)"));

    view
      .find((n) => n.type === "button" && n.text().includes("Vị trí hai (mẫu)"))
      .props.onClick();
    await view.flush();

    view
      .find((n) => n.type === "button" && n.text().includes("Vị trí bốn (mẫu)"))
      .props.onClick();
    await view.flush();

    fastGate.resolve({ response: { ok: true, status: 200 }, data: rub4 });
    await view.waitFor(() => view.text().includes("Tiêu chí mới (mẫu)"));

    slowGate.resolve({ response: { ok: true, status: 200 }, data: rub2 });
    await settle(view);
    assert.ok(view.text().includes("Tiêu chí mới (mẫu)"));
    assert.equal(view.text().includes("Tiêu chí chậm (mẫu)"), false);
  } finally {
    view.unmount();
  }
});

test("a non-approved rubric returned for preview is treated as a load error", async () => {
  const openPos = makePosition({ id: "pos-1" });
  const pos2 = makePosition({
    id: "pos-2",
    title: "Vị trí nháp (mẫu)",
    readiness: { ...openPos.readiness, rubric_id: "rub-draft" },
  });
  const draftRubric = makeRubric({
    id: "rub-draft",
    position_id: "pos-2",
    status: "draft",
    approved_by: null,
  });
  const { session } = makeFakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/companies") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [makeCompany("comp-1", "Công ty A (mẫu)")],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    if (apiPath === "/staff/v1/companies/{company_id}/positions") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [pos2],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    return { response: { ok: true, status: 200 }, data: draftRubric };
  });

  const view = mount(RubricReuse, {
    session,
    companyId: "comp-1",
    position: openPos,
    rubricDirty: false,
    disabled: false,
    onReuse: noop,
  });
  try {
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("Vị trí nháp (mẫu)"));
    view
      .find(
        (n) => n.type === "button" && n.text().includes("Vị trí nháp (mẫu)"),
      )
      .props.onClick();
    await view.waitFor(() =>
      view
        .text()
        .includes("Chưa tải được bộ tiêu chí. Kiểm tra kết nối rồi thử lại."),
    );
    assert.equal(
      view.find((n) => n.type === "button" && n.text() === "Đưa vào biểu mẫu")
        .props.disabled,
      true,
    );
  } finally {
    view.unmount();
  }
});

test("an expired session drops late list and preview replies", async () => {
  const openPos = makePosition({ id: "pos-1" });
  const pos2 = makePosition({
    id: "pos-2",
    title: "Vị trí sau hết hạn (mẫu)",
    readiness: { ...openPos.readiness, rubric_id: "rub-2" },
  });
  const rub2 = makeRubric({
    id: "rub-2",
    position_id: "pos-2",
    definition: makeDefinition({
      criteria: [makeCriterion({ key: "late_k", title: "Tiêu chí phiên cũ" })],
    }),
  });

  const listGate = deferred();
  const expiredList = makeFakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/companies") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [makeCompany("comp-1", "Công ty A (mẫu)")],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    return listGate.promise;
  });
  const listView = mount(RubricReuse, {
    session: expiredList.session,
    companyId: "comp-1",
    position: openPos,
    rubricDirty: false,
    disabled: false,
    onReuse: noop,
  });
  try {
    listView
      .find(
        (n) =>
          n.type === "button" &&
          n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
      )
      .props.onClick();
    await listView.flush();
    expiredList.session.expire();
    listGate.resolve({
      response: { ok: true, status: 200 },
      data: {
        items: [pos2],
        next_after: null,
        limit: 20,
        constraints: { search_characters: 100 },
      },
    });
    await settle(listView);
    assert.equal(listView.text().includes("Vị trí sau hết hạn (mẫu)"), false);
  } finally {
    listView.unmount();
  }

  const previewGate = deferred();
  const expiredPreview = makeFakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/companies") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [makeCompany("comp-1", "Công ty A (mẫu)")],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    if (apiPath === "/staff/v1/companies/{company_id}/positions") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [pos2],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    return previewGate.promise;
  });
  const previewView = mount(RubricReuse, {
    session: expiredPreview.session,
    companyId: "comp-1",
    position: openPos,
    rubricDirty: false,
    disabled: false,
    onReuse: noop,
  });
  try {
    previewView
      .find(
        (n) =>
          n.type === "button" &&
          n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
      )
      .props.onClick();
    await previewView.waitFor(() =>
      previewView.text().includes("Vị trí sau hết hạn (mẫu)"),
    );
    previewView
      .find(
        (n) =>
          n.type === "button" && n.text().includes("Vị trí sau hết hạn (mẫu)"),
      )
      .props.onClick();
    await previewView.flush();
    expiredPreview.session.expire();
    previewGate.resolve({ response: { ok: true, status: 200 }, data: rub2 });
    await settle(previewView);
    assert.equal(previewView.text().includes("Tiêu chí phiên cũ"), false);
    assert.equal(
      previewView.find(
        (n) => n.type === "button" && n.text() === "Đưa vào biểu mẫu",
      ).props.disabled,
      true,
    );
  } finally {
    previewView.unmount();
  }
});

test("without a JD the action is locked and says why", () => {
  const noJdPos = makePosition({ current_jd_id: null });
  const { session, requests } = makeFakeSession(async () => ({
    response: { ok: true, status: 200 },
    data: {},
  }));
  const view = mount(RubricReuse, {
    session,
    companyId: "comp-1",
    position: noJdPos,
    rubricDirty: false,
    disabled: false,
    onReuse: noop,
  });
  try {
    const button = view.find(
      (n) =>
        n.type === "button" &&
        n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
    );
    assert.ok(button);
    assert.equal(button.props.disabled, true);
    const reasonId = button.props["aria-describedby"];
    assert.ok(reasonId);
    const reason = view.find((n) => n.props?.id === reasonId);
    assert.ok(reason);
    assert.equal(
      reason.text(),
      "Vị trí cần có mô tả công việc trước khi dùng lại bộ tiêu chí. Lưu mô tả ở thẻ Mô tả.",
    );
    assert.equal(requests.length, 0);
  } finally {
    view.unmount();
  }
});

test("unsaved content is announced before it is replaced", async () => {
  const openPos = makePosition();
  const warning =
    "Biểu mẫu đang có nội dung chưa lưu. Đưa bộ tiêu chí này vào sẽ thay nội dung đó.";
  const makeListSession = () =>
    makeFakeSession(async () => ({
      response: { ok: true, status: 200 },
      data: {
        items: [],
        next_after: null,
        limit: 20,
        constraints: { search_characters: 100 },
      },
    })).session;

  const dirtyView = mount(RubricReuse, {
    session: makeListSession(),
    companyId: "comp-1",
    position: openPos,
    rubricDirty: true,
    disabled: false,
    onReuse: noop,
  });
  try {
    dirtyView.find((n) => n.type === "button").props.onClick();
    await dirtyView.flush();
    assert.ok(dirtyView.text().includes(warning));
  } finally {
    dirtyView.unmount();
  }

  const cleanView = mount(RubricReuse, {
    session: makeListSession(),
    companyId: "comp-1",
    position: openPos,
    rubricDirty: false,
    disabled: false,
    onReuse: noop,
  });
  try {
    cleanView.find((n) => n.type === "button").props.onClick();
    await cleanView.flush();
    assert.equal(cleanView.text().includes(warning), false);
  } finally {
    cleanView.unmount();
  }
});

test("a failed list or preview can be tried again", async () => {
  const openPos = makePosition({ id: "pos-1" });
  const pos2 = makePosition({
    id: "pos-2",
    title: "Vị trí tải lại (mẫu)",
    readiness: { ...openPos.readiness, rubric_id: "rub-2" },
  });
  const rub2 = makeRubric({
    id: "rub-2",
    position_id: "pos-2",
    definition: makeDefinition({
      criteria: [makeCriterion({ key: "retry_k", title: "Tiêu chí thử lại" })],
    }),
  });
  let positionCalls = 0;
  let rubricCalls = 0;
  const { session } = makeFakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/companies") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [makeCompany("comp-1", "Công ty A (mẫu)")],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    if (apiPath === "/staff/v1/companies/{company_id}/positions") {
      positionCalls += 1;
      if (positionCalls === 1) {
        return {
          response: { ok: false, status: 503 },
          error: { code: "X", message: "Lỗi mẫu." },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [pos2],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    rubricCalls += 1;
    if (rubricCalls === 1) {
      return {
        response: { ok: false, status: 503 },
        error: { code: "X", message: "Lỗi tải bộ tiêu chí mẫu." },
      };
    }
    return { response: { ok: true, status: 200 }, data: rub2 };
  });

  const view = mount(RubricReuse, {
    session,
    companyId: "comp-1",
    position: openPos,
    rubricDirty: false,
    disabled: false,
    onReuse: noop,
  });
  try {
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("Lỗi mẫu."));

    view
      .find((n) => n.type === "button" && n.text() === "Thử lại")
      .props.onClick();
    await view.waitFor(() => view.text().includes("Vị trí tải lại (mẫu)"));

    view
      .find(
        (n) => n.type === "button" && n.text().includes("Vị trí tải lại (mẫu)"),
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("Lỗi tải bộ tiêu chí mẫu."));

    view
      .find((n) => n.type === "button" && n.text() === "Thử lại")
      .props.onClick();
    await view.waitFor(() => view.text().includes("Tiêu chí thử lại"));
  } finally {
    view.unmount();
  }
});

test("a copied rubric becomes an unsaved draft of this position", async () => {
  const fakeSession = { ticket: () => 1 };
  const store = new Map();
  const scopeKey = "scope-reuse-1";
  const existing = makeRubric({
    id: "r1",
    position_id: "pos-1",
    version: 1,
    definition: makeDefinition({
      title: "Bộ hiện có",
      jd_id: "jd-new",
      criteria: [makeCriterion({ key: "python_backend", weight: "100" })],
    }),
  });
  const copiedFromSameCompany = makeRubric({
    id: "r-same",
    position_id: "pos-other",
    version: 3,
    definition: makeDefinition(),
  });
  const sameFrom = {
    companyName: null,
    positionTitle: "Kế toán (mẫu)",
    version: 3,
  };
  let latest = null;
  function Probe() {
    latest = usePositionDraft({
      session: fakeSession,
      authority: "auth-1",
      scopeKey,
      store,
      initial: undefined,
      selected: "pos-1",
      position: makePosition({ id: "pos-1", current_jd_id: "jd-new" }),
      jds: [],
      sources: [makeSource("src-1", "approved")],
      rubrics: [existing],
    });
    return null;
  }

  const view = mount(Probe, {});
  try {
    // Reusing within the same company preserves keys (with collision suffix against history).
    assert.equal(latest.reuseRubric(copiedFromSameCompany, sameFrom), true);
    await view.flush();

    assert.equal(latest.definition.jd_id, "jd-new");
    assert.equal(latest.definition.criteria[0].key, "python_backend_2");
    assert.equal(latest.definitionBase, "r1");
    assert.equal(latest.report, null);
    assert.deepEqual(latest.reviewed, []);
    assert.equal(latest.rubricEditor, true);
    assert.equal(latest.aiDraft, null);
    assert.equal(latest.dirty, true);
    assert.equal(latest.rubricDirty, true);
    assert.deepEqual(latest.reused, sameFrom);
    assert.deepEqual(store.get(scopeKey).reused, sameFrom);

    // Existing overwrite guard in replaceRubric protects the unsaved copied draft.
    const prevConfirm = globalThis.window.confirm;
    let confirmCalls = 0;
    globalThis.window.confirm = () => {
      confirmCalls += 1;
      return false;
    };
    try {
      assert.equal(
        latest.reuseRubric(existing, { ...sameFrom, version: 9 }),
        false,
      );
      await view.flush();
      assert.equal(confirmCalls, 1);
      assert.deepEqual(latest.reused, sameFrom);
    } finally {
      if (prevConfirm === undefined) delete globalThis.window.confirm;
      else globalThis.window.confirm = prevConfirm;
    }

    // Reusing from another company clears every criterion key so keys regenerate from edited titles.
    const otherFrom = {
      companyName: "Công ty B (mẫu)",
      positionTitle: "Kế toán (mẫu)",
      version: 3,
    };
    const prevConfirm2 = globalThis.window.confirm;
    globalThis.window.confirm = () => true;
    try {
      assert.equal(latest.reuseRubric(copiedFromSameCompany, otherFrom), true);
      await view.flush();
      assert.equal(latest.definition.criteria[0].key, "");
      assert.equal(latest.definition.criteria[1].key, "");
      assert.deepEqual(latest.reused, otherFrom);
    } finally {
      if (prevConfirm2 === undefined) delete globalThis.window.confirm;
      else globalThis.window.confirm = prevConfirm2;
    }
  } finally {
    view.unmount();
  }
});

test("a copied rubric and an AI draft bring their own cut-offs over the text typed before", async () => {
  const fakeSession = { ticket: () => 1 };
  const policy = structuredClone(DEFAULT_POLICY);
  policy.intervals[0].upper = "3";
  policy.intervals[1].lower = "3";
  policy.intervals[1].upper = "4.5";
  policy.intervals[2].lower = "4.5";
  const banded = makeRubric({ definition: makeDefinition({ policy }) });
  const store = new Map();
  let latest = null;
  function Probe() {
    latest = usePositionDraft({
      session: fakeSession,
      authority: "auth-1",
      scopeKey: "scope-cutoffs",
      store,
      initial: undefined,
      selected: "pos-1",
      position: makePosition({ id: "pos-1", current_jd_id: "jd-new" }),
      jds: [],
      sources: [],
      rubrics: [],
    });
    return null;
  }

  const view = mount(Probe, {});
  const prevConfirm = globalThis.window.confirm;
  globalThis.window.confirm = () => true;
  try {
    for (const action of [
      () =>
        latest.reuseRubric(banded, {
          companyName: null,
          positionTitle: "Vị trí khác (mẫu)",
          version: 1,
        }),
      () =>
        latest.applyAiDraft(banded.definition, {
          prompt_version: "rd-v1",
          turn: 1,
          definition: banded.definition,
          notes_vi: "",
          quality: banded.quality,
        }),
    ]) {
      latest.startBlankRubric();
      await view.flush();
      latest.setCutoffs({ review: "2,5", hire: "4," });
      await view.flush();
      assert.equal(latest.rubricDirty, true);
      action();
      await view.flush();
      assert.deepEqual(latest.cutoffs, { review: "3", hire: "4,5" });
      assert.deepEqual(store.get("scope-cutoffs").cutoffs, latest.cutoffs);
    }
  } finally {
    if (prevConfirm === undefined) delete globalThis.window.confirm;
    else globalThis.window.confirm = prevConfirm;
    view.unmount();
  }
});

test("starting another way drops the copy mark", async () => {
  const fakeSession = { ticket: () => 1 };
  const store = new Map();
  const sampleRubric = makeRubric({ id: "r1" });
  const aiResult = {
    prompt_version: "rd-v1",
    turn: 1,
    definition: makeDefinition({ title: "Bản AI" }),
    notes_vi: "",
    quality: {
      weight_total: "100",
      approval_ready: false,
      execution_ready: false,
      issues: [],
    },
  };
  const from = {
    companyName: null,
    positionTitle: "Vị trí khác (mẫu)",
    version: 1,
  };
  let latest = null;
  function Probe() {
    latest = usePositionDraft({
      session: fakeSession,
      authority: "auth-1",
      scopeKey: "scope-drop",
      store,
      initial: undefined,
      selected: "pos-1",
      position: makePosition({ id: "pos-1", current_jd_id: "jd-new" }),
      jds: [],
      sources: [makeSource("src-1", "approved")],
      rubrics: [sampleRubric],
    });
    return null;
  }

  const view = mount(Probe, {});
  try {
    for (const action of [
      () => latest.startBlankRubric(),
      () => latest.useRubric(sampleRubric),
      () => latest.applyAiDraft(aiResult.definition, aiResult),
      () => latest.resetDrafts(),
    ]) {
      latest.reuseRubric(sampleRubric, from);
      await view.flush();
      assert.deepEqual(latest.reused, from);
      action();
      await view.flush();
      assert.equal(latest.reused, null);
    }
  } finally {
    view.unmount();
  }
});

test("a position without a JD cannot take a copy", async () => {
  const fakeSession = { ticket: () => 1 };
  let latest = null;
  function Probe() {
    latest = usePositionDraft({
      session: fakeSession,
      authority: "auth-1",
      scopeKey: "scope-no-jd",
      store: new Map(),
      initial: undefined,
      selected: "pos-1",
      position: makePosition({ id: "pos-1", current_jd_id: null }),
      jds: [],
      sources: [],
      rubrics: [],
    });
    return null;
  }

  const view = mount(Probe, {});
  try {
    assert.equal(
      latest.reuseRubric(makeRubric(), {
        companyName: null,
        positionTitle: "Vị trí khác (mẫu)",
        version: 1,
      }),
      false,
    );
    await view.flush();
    assert.equal(latest.rubricEditor, false);
    assert.equal(latest.reused, null);
  } finally {
    view.unmount();
  }
});

test("the notice names the other client only when there is one", () => {
  const otherView = mount(ReusedRubricNotice, {
    reused: {
      companyName: "Công ty B (mẫu)",
      positionTitle: "Kế toán (mẫu)",
      version: 3,
    },
    definition: makeDefinition({
      criteria: [makeCriterion({ source_ids: [] })],
    }),
  });
  try {
    const text = otherView.text();
    assert.ok(text.includes("của Công ty B (mẫu)"));
    assert.ok(
      text.includes(
        "Bỏ mọi chỗ nhắc tên hoặc thông tin riêng của Công ty B (mẫu).",
      ),
    );
    assert.ok(text.includes("Có tiêu chí chưa gắn nguồn của vị trí này."));
    const box = otherView.find((n) => n.props?.id === REUSED_NOTICE_ID);
    assert.ok(box);
    assert.equal(box.props.tabIndex, -1);
  } finally {
    otherView.unmount();
  }

  const sameView = mount(ReusedRubricNotice, {
    reused: {
      companyName: null,
      positionTitle: "Kế toán (mẫu)",
      version: 3,
    },
    definition: makeDefinition({
      criteria: [makeCriterion({ source_ids: ["src-1"] })],
    }),
  });
  try {
    const text = sameView.text();
    assert.equal(text.includes("của Công ty B (mẫu)"), false);
    assert.equal(
      text.includes("Bỏ mọi chỗ nhắc tên hoặc thông tin riêng của"),
      false,
    );
    assert.equal(
      text.includes("Có tiêu chí chưa gắn nguồn của vị trí này."),
      false,
    );
    const box = sameView.find((n) => n.props?.id === REUSED_NOTICE_ID);
    assert.ok(box);
    assert.equal(box.props.tabIndex, -1);
  } finally {
    sameView.unmount();
  }
});

test("a saved draft keeps the mark and an approved one clears it", async () => {
  const session = makeRealSession();
  const authority = staffAuthorityKey(session);
  const scopeKey = "scope-runner-reuse";
  const reused = {
    companyName: "Công ty B (mẫu)",
    positionTitle: "Kế toán (mẫu)",
    version: 3,
  };
  const store = new Map([
    [
      scopeKey,
      {
        authority,
        ticket: session.ticket(),
        selected: "pos-1",
        position: makePosition({ id: "pos-1" }),
        dirty: true,
        dirtyAreas: {
          title: false,
          jd: false,
          source: false,
          jdSource: false,
          rubric: true,
        },
        title: "",
        jdContent: "",
        jdSource: "",
        referenceDate: "",
        jdStart: null,
        sourceDraft: { title: "", content: "", provenance: "", license: "" },
        sourceBase: null,
        sourceStart: null,
        jdSourceDraft: null,
        definition: blankDefinition("jd-new", "Bộ tiêu chí"),
        definitionBase: null,
        definitionStart: null,
        cutoffs: null,
        copiedFromJd: null,
        rubricFormSerial: 1,
        report: null,
        reviewed: [],
        rubricEditor: true,
        aiDraft: null,
        reused,
        conflict: false,
      },
    ],
  ]);

  const received = [];
  let runner = null;
  function Probe() {
    runner = usePositionCommandRunner({
      session,
      authority,
      scopeKey,
      store,
      selected: "pos-1",
      canWrite: true,
      conflict: false,
      aliveRef: { current: true },
      viewRef: { current: 1 },
      currentSelectedRef: { current: "pos-1" },
      writeAllowedRef: { current: true },
      restoredRef: { current: undefined },
      onPositionSaved: noop,
      onSourceSaved: noop,
      onRubricSaved: (rubric) => {
        received.push(rubric);
      },
      onClearCommandUi: noop,
      onSetReport: noop,
      onSetConflict: noop,
      onRestoreConflict: noop,
      onSetLoading: noop,
      onSetMessage: noop,
      onSetSuccess: noop,
      onSetRestoredResult: noop,
      onRefresh: noop,
    });
    return null;
  }

  const view = mount(Probe, {});
  try {
    const draftRecord = makeRubric({
      id: "r2",
      status: "draft",
      approved_by: null,
    });
    await runner.send(async () => ({
      positionRevision: 5,
      rubric: draftRecord,
    }));
    await view.flush();
    assert.deepEqual(store.get(scopeKey).reused, reused);
    assert.equal(received.length, 1);
    assert.equal(received[0].id, "r2");

    const approvedRecord = makeRubric({ id: "r3", status: "approved" });
    await runner.send(async () => ({
      positionRevision: 6,
      rubric: approvedRecord,
    }));
    await view.flush();
    assert.equal(store.get(scopeKey).reused, null);
    assert.equal(received.length, 2);
    assert.equal(received[1].id, "r3");
  } finally {
    view.unmount();
    session.clear();
  }
});

test("applying a reused rubric in RubricTab focuses the in-form notice and folds every criterion as Chưa xem", async () => {
  const openPos = makePosition({ id: "pos-1", current_jd_id: "jd-new" });
  const otherPos = makePosition({
    id: "pos-2",
    title: "Kế toán (mẫu)",
    readiness: { ...openPos.readiness, rubric_id: "rub-2" },
  });
  const rub2 = makeRubric({
    id: "rub-2",
    position_id: "pos-2",
    version: 2,
    definition: makeDefinition(),
  });
  const { session } = makeFakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/companies") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [makeCompany("comp-1", "Công ty A (mẫu)")],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    if (apiPath === "/staff/v1/companies/{company_id}/positions") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [openPos, otherPos],
          next_after: null,
          limit: 20,
          constraints: { search_characters: 100 },
        },
      };
    }
    return { response: { ok: true, status: 200 }, data: rub2 };
  });

  const store = new Map();
  function TabHarness() {
    const draft = usePositionDraft({
      session,
      authority: "auth-1",
      scopeKey: "scope-tab-reuse",
      store,
      initial: undefined,
      selected: openPos.id,
      position: openPos,
      jds: [],
      sources: [makeSource("src-1", "approved")],
      rubrics: [],
    });
    return h(RubricTab, {
      session,
      companyId: "comp-1",
      position: openPos,
      canWrite: true,
      archived: false,
      currentJdId: openPos.current_jd_id,
      jds: [],
      sources: [makeSource("src-1", "approved")],
      rubrics: [],
      bounds: SAMPLE_BOUNDS,
      disabled: false,
      conflict: false,
      rubricEditor: draft.rubricEditor,
      rubricFormSerial: draft.rubricFormSerial,
      rubricDirty: draft.rubricDirty,
      aiDraft: draft.aiDraft,
      reused: draft.reused,
      definition: draft.definition,
      copiedFromJd: draft.copiedFromJd,
      report: draft.report,
      reviewed: draft.reviewed,
      onStartBlank: draft.startBlankRubric,
      onApplyAiDraft: draft.applyAiDraft,
      onReuseRubric: draft.reuseRubric,
      onDefinitionChange: draft.setDefinition,
      onToggleReviewed: noop,
      onSaveRubric: noop,
      onUseRubric: draft.useRubric,
      jdSourceDraft: draft.jdSourceDraft,
      onJdSourceDraftChange: draft.setJdSourceDraft,
    });
  }

  const view = mount(TabHarness, {});
  try {
    const opener = view.find(
      (n) =>
        n.type === "button" &&
        n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
    );
    assert.ok(opener);
    opener.focus();
    opener.props.onClick();
    await view.waitFor(() => view.text().includes("Kế toán (mẫu)"));

    view
      .find((n) => n.type === "button" && n.text().includes("Kế toán (mẫu)"))
      .props.onClick();
    await view.waitFor(() => view.text().includes("Kinh nghiệm Python"));

    view
      .find((n) => n.type === "button" && n.text() === "Đưa vào biểu mẫu")
      .props.onClick();
    await view.waitFor(
      () => view.find((n) => n.props?.id === REUSED_NOTICE_ID) !== null,
    );

    const notice = view.find((n) => n.props?.id === REUSED_NOTICE_ID);
    assert.equal(globalThis.document.activeElement, notice);
    assert.notEqual(globalThis.document.activeElement, opener);

    const criterionRows = view.findAll(
      (n) => n.type === "button" && n.props?.["data-fold"] === "criterion-row",
    );
    assert.equal(criterionRows.length, 2);
    for (const row of criterionRows) {
      assert.equal(row.props["aria-expanded"], false);
      assert.ok(row.text().includes("Chưa xem"));
    }
  } finally {
    view.unmount();
  }
});

test("Lỗi 19: dialog names the selected company even when off page one and keeps position/company names in preview after search changes", async () => {
  const openPos = makePosition({ id: "pos-open", company_id: "comp-open" });
  const compB = makeCompany("comp-b", "Công ty B (mẫu)");
  const compC = makeCompany("comp-c", "Công ty C (mẫu)");
  const posOpenSib = makePosition({
    id: "pos-open-sib",
    company_id: "comp-open",
    title: "Kỹ sư cùng công ty",
  });
  const posB = makePosition({
    id: "pos-b",
    company_id: "comp-b",
    title: "Kế toán (mẫu)",
    readiness: { ...openPos.readiness, rubric_id: "rub-b" },
  });
  const rubB = makeRubric({
    id: "rub-b",
    position_id: "pos-b",
    version: 3,
    definition: makeDefinition({ title: "Bộ tiêu chí B" }),
  });

  const { session } = makeFakeSession(async (apiPath, options) => {
    if (apiPath === "/staff/v1/companies") {
      const q = (options.params?.query?.q ?? "").toLowerCase();
      // Open company is intentionally NOT on page 1.
      const all = [compB, compC];
      return {
        response: { ok: true, status: 200 },
        data: {
          items: q ? all.filter((c) => c.name.toLowerCase().includes(q)) : all,
          next_after: null,
          constraints: { search_characters: 100 },
        },
      };
    }
    if (apiPath === "/staff/v1/companies/{company_id}/positions") {
      const cid = options.params?.path?.company_id;
      const q = (options.params?.query?.q ?? "").toLowerCase();
      const list = cid === "comp-b" ? [posB] : [posOpenSib];
      return {
        response: { ok: true, status: 200 },
        data: {
          items: q
            ? list.filter((p) => p.title.toLowerCase().includes(q))
            : list,
          next_after: null,
          constraints: { search_characters: 100 },
        },
      };
    }
    return { response: { ok: true, status: 200 }, data: rubB };
  });

  const origSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) =>
    origSetTimeout(fn, ms === 300 ? 5 : ms, ...args);
  const view = mount(RubricReuse, {
    session,
    companyId: "comp-open",
    position: openPos,
    rubricDirty: false,
    disabled: false,
    onReuse: () => true,
  });
  try {
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("Kỹ sư cùng công ty"));
    assert.ok(
      view.text().includes("Công ty đang chọn: công ty của vị trí đang mở"),
      "column 2 must identify the open company even when absent from page 1",
    );

    view
      .find((n) => n.type === "button" && n.text().includes("Công ty B (mẫu)"))
      .props.onClick();
    await view.waitFor(() => view.text().includes("Kế toán (mẫu)"));
    assert.ok(view.text().includes("Công ty đang chọn: Công ty B (mẫu)"));

    view
      .find((n) => n.type === "button" && n.text().includes("Kế toán (mẫu)"))
      .props.onClick();
    await view.waitFor(() => view.text().includes("2 tiêu chí, bản 3, duyệt"));
    assert.ok(
      view.text().includes("Vị trí: Kế toán (mẫu) — Công ty B (mẫu)"),
      "preview must name both position and other company",
    );

    // Change BOTH searches so Công ty B and Kế toán vanish from the lists.
    const inputs = view.findAll((n) => n.type === "input");
    assert.equal(inputs.length, 2);
    inputs[0].props.onChange({ target: { value: "Công ty C" } });
    inputs[1].props.onChange({ target: { value: "Không khớp" } });
    await view.waitFor(() => {
      const companyList = view.find(
        (n) => n.props?.["aria-label"] === "Danh sách công ty",
      );
      return (
        companyList !== null &&
        companyList.text().includes("Công ty C (mẫu)") &&
        !companyList.text().includes("Công ty B (mẫu)") &&
        view
          .text()
          .includes(
            "Công ty này không có vị trí nào khác. Chọn công ty khác để chép.",
          )
      );
    });
    assert.ok(view.text().includes("Công ty đang chọn: Công ty B (mẫu)"));
    assert.ok(view.text().includes("Vị trí: Kế toán (mẫu) — Công ty B (mẫu)"));
  } finally {
    globalThis.setTimeout = origSetTimeout;
    view.unmount();
  }
});

test("Lỗi 21: one persistent sr-only role=status updates from empty to loading to loaded preview summary", async () => {
  const openPos = makePosition({ id: "pos-open", company_id: "comp-1" });
  const posOther = makePosition({
    id: "pos-other",
    company_id: "comp-1",
    title: "Chuyên viên QA",
    readiness: { ...openPos.readiness, rubric_id: "rub-other" },
  });
  const rubOther = makeRubric({
    id: "rub-other",
    position_id: "pos-other",
    version: 4,
    definition: makeDefinition({ title: "Bộ QA" }),
  });
  const previewGate = deferred();
  const { session } = makeFakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/companies") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [makeCompany("comp-1", "Công ty A")],
          next_after: null,
          constraints: { search_characters: 100 },
        },
      };
    }
    if (apiPath === "/staff/v1/companies/{company_id}/positions") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [posOther],
          next_after: null,
          constraints: { search_characters: 100 },
        },
      };
    }
    return previewGate.promise;
  });

  const view = mount(RubricReuse, {
    session,
    companyId: "comp-1",
    position: openPos,
    rubricDirty: false,
    disabled: false,
    onReuse: () => true,
  });
  try {
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("Chuyên viên QA"));

    const liveStatus = () =>
      view.find(
        (n) =>
          n.props?.role === "status" && n.props?.["aria-live"] === "polite",
      );
    const statusNode = liveStatus();
    assert.ok(statusNode);
    assert.equal(statusNode.text(), "");

    view
      .find((n) => n.type === "button" && n.text().includes("Chuyên viên QA"))
      .props.onClick();
    await view.waitFor(() => liveStatus()?.text() === "Đang tải bộ tiêu chí…");
    assert.equal(liveStatus(), statusNode, "same status node must be reused");
    const loadingStatusNodes = view.findAll(
      (n) => n.props?.role === "status" && n.text() === "Đang tải bộ tiêu chí…",
    );
    assert.equal(
      loadingStatusNodes.length,
      1,
      "loading text must not duplicate role=status",
    );

    previewGate.resolve({
      response: { ok: true, status: 200 },
      data: rubOther,
    });
    await view.waitFor(() =>
      liveStatus()?.text().includes("2 tiêu chí, bản 4, duyệt"),
    );
    assert.equal(liveStatus(), statusNode, "same status node updates on load");
  } finally {
    view.unmount();
  }
});

test("Lỗi 23 (1): debounced company search sends q and drops a stale slower response", async () => {
  const openPos = makePosition({ id: "pos-open", company_id: "comp-1" });
  const alphaGate = deferred();
  const companyQueries = [];
  const { session } = makeFakeSession(async (apiPath, options) => {
    if (apiPath === "/staff/v1/companies") {
      const q = options.params?.query?.q ?? "";
      companyQueries.push(q);
      if (q === "Alpha") return alphaGate.promise;
      if (q === "Beta") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [makeCompany("comp-beta", "Công ty Beta Mới")],
            next_after: null,
            constraints: { search_characters: 100 },
          },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [makeCompany("comp-1", "Công ty Ban Đầu")],
          next_after: null,
          constraints: { search_characters: 100 },
        },
      };
    }
    return {
      response: { ok: true, status: 200 },
      data: {
        items: [],
        next_after: null,
        constraints: { search_characters: 100 },
      },
    };
  });

  const origSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) =>
    origSetTimeout(fn, ms === 300 ? 5 : ms, ...args);
  const view = mount(RubricReuse, {
    session,
    companyId: "comp-1",
    position: openPos,
    rubricDirty: false,
    disabled: false,
    onReuse: () => true,
  });
  try {
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("Công ty Ban Đầu"));

    const companySearch = view.findAll((n) => n.type === "input")[0];
    companySearch.props.onChange({ target: { value: "Alpha" } });
    await view.waitFor(() => companyQueries.includes("Alpha"));

    companySearch.props.onChange({ target: { value: "Beta" } });
    await view.waitFor(() => view.text().includes("Công ty Beta Mới"));
    assert.ok(companyQueries.includes("Beta"));

    // Resolve stale Alpha response late: Beta must remain shown.
    alphaGate.resolve({
      response: { ok: true, status: 200 },
      data: {
        items: [makeCompany("comp-alpha", "Công ty Alpha Cũ")],
        next_after: null,
        constraints: { search_characters: 100 },
      },
    });
    await settle(view);
    assert.ok(view.text().includes("Công ty Beta Mới"));
    assert.equal(view.text().includes("Công ty Alpha Cũ"), false);
  } finally {
    globalThis.setTimeout = origSetTimeout;
    view.unmount();
  }
});

test("Lỗi 23 (2): paged load-more sends next_after, keeps page 1 on page-2 failure, and retries with the same cursor", async () => {
  const openPos = makePosition({ id: "pos-open", company_id: "comp-1" });
  const afterSeen = [];
  let page2Attempts = 0;
  const { session } = makeFakeSession(async (apiPath, options) => {
    if (apiPath === "/staff/v1/companies") {
      const after = options.params?.query?.after ?? null;
      afterSeen.push(after);
      if (after === "cursor-p2") {
        page2Attempts += 1;
        if (page2Attempts === 1) {
          return {
            response: { ok: false, status: 503 },
            error: { message: "Trang hai tạm lỗi." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [makeCompany("comp-2", "Công ty Trang Hai")],
            next_after: null,
            constraints: { search_characters: 100 },
          },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [makeCompany("comp-1", "Công ty Trang Một")],
          next_after: "cursor-p2",
          constraints: { search_characters: 100 },
        },
      };
    }
    return {
      response: { ok: true, status: 200 },
      data: {
        items: [],
        next_after: null,
        constraints: { search_characters: 100 },
      },
    };
  });

  const view = mount(RubricReuse, {
    session,
    companyId: "comp-1",
    position: openPos,
    rubricDirty: false,
    disabled: false,
    onReuse: () => true,
  });
  try {
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
      )
      .props.onClick();
    await view.waitFor(() => view.text().includes("Công ty Trang Một"));

    view
      .find((n) => n.type === "button" && n.text() === "Thêm công ty khác")
      .props.onClick();
    await view.waitFor(() => view.text().includes("Trang hai tạm lỗi."));
    assert.ok(
      view.text().includes("Công ty Trang Một"),
      "existing page 1 items must remain visible on page 2 failure",
    );

    view
      .find((n) => n.type === "button" && n.text() === "Thử lại")
      .props.onClick();
    await view.waitFor(() => view.text().includes("Công ty Trang Hai"));
    assert.ok(view.text().includes("Công ty Trang Một"));
    assert.deepEqual(afterSeen, [null, "cursor-p2", "cursor-p2"]);
  } finally {
    view.unmount();
  }
});

test("Lỗi 23 (3): remounting usePositionDraft with stored snapshot restores reused notice, definition, and rubricDirty", async () => {
  const fakeSession = { ticket: () => ({ generation: 1 }) };
  const store = new Map();
  const scopeKey = "scope-remount-reused";
  const openPos = makePosition({ id: "pos-1", current_jd_id: "jd-new" });
  const copied = makeRubric({
    id: "r-other",
    version: 5,
    definition: makeDefinition({ title: "Bộ tiêu chí khách hàng khác" }),
  });
  const from = {
    companyName: "Công ty Khách Cũ",
    positionTitle: "Trưởng nhóm vận hành",
    version: 5,
  };

  let firstDraft = null;
  function MountProbe({ initial }) {
    firstDraft = usePositionDraft({
      session: fakeSession,
      authority: "auth-1",
      scopeKey,
      store,
      initial,
      selected: openPos.id,
      position: openPos,
      jds: [],
      sources: [makeSource("src-1", "approved")],
      rubrics: [],
    });
    return null;
  }

  const view1 = mount(MountProbe, { initial: undefined });
  try {
    assert.equal(firstDraft.reuseRubric(copied, from), true);
    await view1.flush();
  } finally {
    view1.unmount();
  }

  const savedSnapshot = store.get(scopeKey);
  assert.ok(savedSnapshot);

  let restoredDraft = null;
  function RemountProbe() {
    restoredDraft = usePositionDraft({
      session: fakeSession,
      authority: "auth-1",
      scopeKey,
      store,
      initial: savedSnapshot,
      selected: openPos.id,
      position: openPos,
      jds: [],
      sources: [makeSource("src-1", "approved")],
      rubrics: [],
    });
    return null;
  }

  const view2 = mount(RemountProbe, {});
  try {
    await view2.flush();
    assert.deepEqual(restoredDraft.reused, from);
    assert.equal(restoredDraft.rubricDirty, true);
    assert.equal(restoredDraft.rubricEditor, true);
    assert.deepEqual(
      restoredDraft.definition.criteria.map((c) => c.title),
      copied.definition.criteria.map((c) => c.title),
    );
  } finally {
    view2.unmount();
  }
});

test("vitri-3: reusedDefinition clears keys only when copying from another company, and withCriterionKeys regenerates from the edited title", () => {
  const source = makeDefinition({
    criteria: [
      makeCriterion({
        key: "quy_trinh_ngan_hang_an_binh",
        title: "Quy trình Ngân hàng An Bình",
        weight: "100",
      }),
    ],
  });
  const targetBase = {
    positionTitle: "Chuyên viên vận hành",
    jdId: "jd-dong-a",
    sources: [makeSource("src-dong-a", "approved")],
    rubrics: [],
  };

  const otherCompanyCopy = reusedDefinition(source, {
    ...targetBase,
    otherCompany: true,
  });
  assert.equal(otherCompanyCopy.criteria[0].key, "");

  const renamed = {
    ...otherCompanyCopy,
    criteria: [
      {
        ...otherCompanyCopy.criteria[0],
        title: "Quy trình Ngân hàng Đông Á",
      },
    ],
  };
  assert.equal(
    withCriterionKeys(renamed).criteria[0].key,
    "quy_trinh_ngan_hang_dong_a",
  );

  const sameCompanyCopy = reusedDefinition(source, {
    ...targetBase,
    otherCompany: false,
  });
  assert.equal(sameCompanyCopy.criteria[0].key, "quy_trinh_ngan_hang_an_binh");
});

test("vitri-3: saving a draft before renaming still regenerates keys on approval while keeping approved keys of this position", async (t) => {
  const hadWindow = "window" in globalThis;
  if (!hadWindow) {
    globalThis.window = { addEventListener() {}, removeEventListener() {} };
  }
  const { PositionWorkspace } = loadTsxModule(
    "apps/desktop/src/positions/workspace.tsx",
  );
  if (!hadWindow) {
    delete globalThis.window;
  }

  const { requestAnimationFrame, cancelAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    Object.assign(globalThis, { requestAnimationFrame, cancelAnimationFrame });
  });

  const session = makeRealSession();
  const identity = session.identity();
  const access = {
    identity,
    permissions: ["company.read", "position.read", "position.write"],
    staff_access_version: 1,
  };

  const compA = makeCompany("comp-a", "Ngân hàng An Bình");
  const compB = makeCompany("comp-b", "Ngân hàng Đông Á");
  const jdB = {
    id: "jd-b",
    position_id: "pos-b",
    version: 1,
    status: "approved",
    content: "Mô tả công việc Ngân hàng Đông Á.",
    source: "Nội bộ",
    reference_date: null,
    previous_jd_id: null,
    author_id: "user-1",
    approved_by: "user-2",
    created_at: "2026-12-01T09:00:00Z",
  };
  const srcB = { ...makeSource("src-b", "approved"), position_id: "pos-b" };
  const posA = makePosition({
    id: "pos-a",
    company_id: "comp-a",
    title: "Chuyên viên vận hành An Bình",
    readiness: {
      ...makePosition().readiness,
      rubric_id: "rub-a",
    },
  });
  const rubA = makeRubric({
    id: "rub-a",
    position_id: "pos-a",
    version: 1,
    definition: makeDefinition({
      title: "Bộ tiêu chí An Bình",
      criteria: [
        makeCriterion({
          key: "quy_trinh_ngan_hang_an_binh",
          title: "Quy trình Ngân hàng An Bình",
          weight: "100",
        }),
      ],
    }),
  });

  let currentPosition = makePosition({
    id: "pos-b",
    company_id: "comp-b",
    title: "Chuyên viên vận hành Đông Á",
    current_jd_id: "jd-b",
    revision: 2,
  });
  let savedRubrics = [];
  const postedRubrics = [];

  session.client = () => ({
    GET: async (apiPath, options = {}) => {
      if (apiPath === "/staff/v1/companies") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [compB, compA],
            next_after: null,
            constraints: { search_characters: 100 },
          },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        const cid = options.params?.path?.company_id;
        return {
          response: { ok: true, status: 200 },
          data: {
            items: cid === "comp-a" ? [posA] : [currentPosition],
            next_after: null,
            constraints: {
              title_characters: 120,
              search_characters: 120,
              jd_content_characters: 8000,
              jd_source_characters: 200,
              max_page_size: 200,
              rubric_text_characters: 4000,
            },
          },
        };
      }
      if (
        apiPath === "/staff/v1/companies/{company_id}/positions/{position_id}"
      ) {
        return { response: { ok: true, status: 200 }, data: currentPosition };
      }
      if (apiPath.endsWith("/jd-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [jdB], next_after_version: null },
        };
      }
      if (apiPath.endsWith("/job-source-versions")) {
        return {
          response: { ok: true, status: 200 },
          data: { items: [srcB], next_after_version: null },
        };
      }
      if (apiPath.endsWith("/rubric-definitions")) {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: savedRubrics,
            next_after_version: null,
            bounds: SAMPLE_BOUNDS,
          },
        };
      }
      if (apiPath.endsWith("/rubric-definitions/{rubric_id}")) {
        return { response: { ok: true, status: 200 }, data: rubA };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      if (apiPath.endsWith("/rubric-definitions")) {
        postedRubrics.push(structuredClone(options.body));
        const version = savedRubrics.length + 1;
        const firstKey = options.body.definition.criteria[0]?.key ?? "";
        const rubric = makeRubric({
          id: `rub-b-${String(version)}`,
          position_id: "pos-b",
          version,
          status: options.body.status,
          previous_id: options.body.previous_id,
          definition: structuredClone(options.body.definition),
          quality:
            options.body.status === "draft"
              ? {
                  weight_total: "100",
                  approval_ready: true,
                  execution_ready: false,
                  issues: [
                    {
                      id: `warn-${String(version)}`,
                      severity: "warning",
                      code: "CHECK_TITLE",
                      message: "Kiểm tra lại tên tiêu chí.",
                      criterion_key: firstKey,
                    },
                  ],
                }
              : {
                  weight_total: "100",
                  approval_ready: true,
                  execution_ready: false,
                  issues: [],
                },
        });
        savedRubrics = [...savedRubrics, rubric];
        currentPosition = {
          ...currentPosition,
          revision: currentPosition.revision + 1,
          readiness: {
            ...currentPosition.readiness,
            rubric_id:
              rubric.status === "approved"
                ? rubric.id
                : currentPosition.readiness.rubric_id,
          },
        };
        return {
          response: { ok: true, status: 201 },
          data: { position_revision: currentPosition.revision, rubric },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const view = mount(PositionWorkspace, {
    session,
    access,
    companyId: "comp-b",
    archived: false,
    openRequest: { companyId: "comp-b", positionId: "pos-b" },
  });
  try {
    await view.waitFor(
      () =>
        view.find(
          (n) =>
            n.type === "button" &&
            n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
        ) !== null && !view.text().includes("Đang tải danh sách vị trí"),
    );

    // 1. Copy from Ngân hàng An Bình and save draft BEFORE renaming.
    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text() === "Dùng lại bộ tiêu chí của vị trí khác",
      )
      .props.onClick();
    await view.flush();
    await view.waitFor(() => view.text().includes("Ngân hàng An Bình"));

    view
      .find(
        (n) => n.type === "button" && n.text().includes("Ngân hàng An Bình"),
      )
      .props.onClick();
    await view.flush();
    await view.waitFor(() =>
      view.text().includes("Chuyên viên vận hành An Bình"),
    );

    view
      .find(
        (n) =>
          n.type === "button" &&
          n.text().includes("Chuyên viên vận hành An Bình"),
      )
      .props.onClick();
    await view.flush();
    await view.waitFor(() =>
      view.text().includes("Quy trình Ngân hàng An Bình"),
    );

    view
      .find((n) => n.type === "button" && n.text() === "Đưa vào biểu mẫu")
      .props.onClick();
    await view.flush();
    await view.waitFor(
      () => view.find((n) => n.props?.id === REUSED_NOTICE_ID) !== null,
    );

    view
      .find((n) => n.type === "button" && n.text() === "Lưu nháp bộ tiêu chí")
      .props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.text().includes("Đã lưu nháp bộ tiêu chí bản 1.") &&
        view.find(
          (n) =>
            n.type === "button" && n.text() === "Soạn bản mới từ bộ tiêu chí 1",
        ) !== null,
    );
    assert.equal(
      postedRubrics[0].definition.criteria[0].key,
      "quy_trinh_ngan_hang_an_binh",
    );
    assert.ok(view.text().includes("Kết quả kiểm tra"));

    // 2. Rename criterion to Đông Á -> old unapproved key + stale report clear, approval gets clean key.
    const rowBtn = view.find(
      (n) => n.type === "button" && n.props?.["data-fold"] === "criterion-row",
    );
    assert.ok(rowBtn);
    if (rowBtn.props["aria-expanded"] === false) {
      rowBtn.props.onClick();
      await view.flush();
    }
    const titleInput = view.find(
      (n) =>
        n.type === "input" && n.props?.value === "Quy trình Ngân hàng An Bình",
    );
    assert.ok(titleInput);
    titleInput.props.onChange({
      target: { value: "Quy trình Ngân hàng Đông Á" },
    });
    await view.flush();
    assert.equal(view.text().includes("Kết quả kiểm tra"), false);

    view
      .find((n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới")
      .props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.text().includes("Đã duyệt bộ tiêu chí bản 2.") &&
        view.find(
          (n) =>
            n.type === "button" && n.text() === "Soạn bản mới từ bộ tiêu chí 2",
        ) !== null,
    );
    assert.equal(
      postedRubrics[1].definition.criteria[0].key,
      "quy_trinh_ngan_hang_dong_a",
    );
    assert.equal(
      postedRubrics[1].definition.criteria[0].key.includes("an_binh"),
      false,
    );

    // 3. Regression: renaming a criterion whose key belongs to an approved rubric of THIS position keeps its key.
    const reuseOwnBtn = view.find(
      (n) =>
        n.type === "button" && n.text() === "Soạn bản mới từ bộ tiêu chí 2",
    );
    assert.ok(reuseOwnBtn);
    reuseOwnBtn.props.onClick();
    await view.flush();

    const rowBtn2 = view.find(
      (n) => n.type === "button" && n.props?.["data-fold"] === "criterion-row",
    );
    assert.ok(rowBtn2);
    if (rowBtn2.props["aria-expanded"] === false) {
      rowBtn2.props.onClick();
      await view.flush();
    }
    const approvedTitleInput = view.find(
      (n) =>
        n.type === "input" && n.props?.value === "Quy trình Ngân hàng Đông Á",
    );
    assert.ok(approvedTitleInput);
    approvedTitleInput.props.onChange({
      target: { value: "Quy trình vận hành chuẩn hóa" },
    });
    await view.flush();

    view
      .find((n) => n.type === "button" && n.text() === "Duyệt bộ tiêu chí mới")
      .props.onClick();
    await view.flush();
    await view.waitFor(
      () =>
        view.text().includes("Đã duyệt bộ tiêu chí bản 3.") &&
        view.find(
          (n) =>
            n.type === "button" && n.text() === "Soạn bản mới từ bộ tiêu chí 3",
        ) !== null,
    );
    assert.equal(
      postedRubrics[2].definition.criteria[0].key,
      "quy_trinh_ngan_hang_dong_a",
    );
  } finally {
    view.unmount();
    session.clear();
  }
});

test("vitri-7: reusedDefinition fills missing policy.precedence while keeping custom intervals", () => {
  const fourIntervals = [
    {
      lower: "1",
      upper: "2",
      lower_closed: true,
      upper_closed: false,
      recommendation: "loai",
    },
    {
      lower: "2",
      upper: "2.5",
      lower_closed: true,
      upper_closed: false,
      recommendation: "loai",
    },
    {
      lower: "2.5",
      upper: "3.75",
      lower_closed: true,
      upper_closed: false,
      recommendation: "xem_xet",
    },
    {
      lower: "3.75",
      upper: "5",
      lower_closed: true,
      upper_closed: true,
      recommendation: "tot",
    },
  ];
  const source = makeDefinition({
    policy: {
      ...DEFAULT_POLICY,
      precedence: null,
      intervals: fourIntervals,
    },
  });
  const result = reusedDefinition(source, {
    positionTitle: "Kỹ sư Backend",
    jdId: "jd-new",
    sources: [makeSource("src-1", "approved")],
    rubrics: [],
    otherCompany: false,
  });
  assert.equal(result.policy?.precedence, DEFAULT_POLICY.precedence);
  assert.deepEqual(result.policy?.intervals, fourIntervals);
});

test("2/vitri-5: reusedDefinition, applyAiDraft, RubricAssistant, and CriterionAuthor enforce bounds.source_limit and assistant ceiling 64", async () => {
  const { RubricAssistant } = loadTsxModule(
    "apps/desktop/src/positions/rubric-assistant.tsx",
  );
  const { CriterionAuthor } = loadTsxModule(
    "apps/desktop/src/positions/rubric-criterion.tsx",
  );

  const makeManySources = (count) =>
    Array.from({ length: count }, (_, idx) => ({
      ...makeSource(`src-${String(idx + 1)}`, "approved"),
      version: idx + 1,
    }));

  const sources33 = makeManySources(33);
  const sources65 = makeManySources(65);
  const expectedNewest32 = sources33.slice(-32).map((s) => s.id);
  const expectedNewest32From65 = sources65.slice(-32).map((s) => s.id);
  const expectedNewest64From65 = sources65.slice(-64).map((s) => s.id);

  // 1. reusedDefinition caps attached approved sources to the newest sourceLimit.
  const reused33 = reusedDefinition(makeDefinition(), {
    positionTitle: "Kỹ sư Backend",
    jdId: "jd-new",
    sources: sources33,
    rubrics: [],
    sourceLimit: 32,
  });
  for (const criterion of reused33.criteria) {
    assert.deepEqual(criterion.source_ids, expectedNewest32);
  }
  const reused65 = reusedDefinition(makeDefinition(), {
    positionTitle: "Kỹ sư Backend",
    jdId: "jd-new",
    sources: sources65,
    rubrics: [],
    sourceLimit: 32,
  });
  for (const criterion of reused65.criteria) {
    assert.deepEqual(criterion.source_ids, expectedNewest32From65);
  }

  // 2. usePositionDraft.applyAiDraft and reuseRubric pass bounds.source_limit.
  const fakeSession = { ticket: () => 1 };
  const unsourcedDef = makeDefinition({
    criteria: [makeCriterion({ key: "k1", weight: "100", source_ids: [] })],
  });
  let draftState = null;
  function DraftProbe({ sources, bounds }) {
    draftState = usePositionDraft({
      session: fakeSession,
      authority: "auth-1",
      scopeKey: "scope-v5",
      store: new Map(),
      initial: undefined,
      selected: "pos-1",
      position: makePosition({ id: "pos-1", current_jd_id: "jd-new" }),
      jds: [],
      sources,
      rubrics: [],
      bounds,
    });
    return null;
  }
  const draftView = mount(DraftProbe, {
    sources: sources33,
    bounds: { ...SAMPLE_BOUNDS, source_limit: 32 },
  });
  try {
    assert.equal(
      draftState.applyAiDraft(unsourcedDef, {
        prompt_version: "rd-v1",
        turn: 1,
        definition: unsourcedDef,
        notes_vi: "",
        quality: { weight_total: "100", issues: [] },
      }),
      true,
    );
    await draftView.flush();
    assert.deepEqual(
      draftState.definition.criteria[0].source_ids,
      expectedNewest32,
    );
  } finally {
    draftView.unmount();
  }

  // 3. RubricAssistant sends at most min(bounds.source_limit, 64) newest sources and disables unchecked boxes at limit.
  const jd1 = {
    id: "jd-1",
    position_id: "pos-1",
    version: 1,
    status: "approved",
    content: "JD mẫu",
    source: "Nội bộ",
    reference_date: null,
    previous_jd_id: null,
    author_id: "user-1",
    approved_by: "user-2",
    created_at: "2026-12-01T09:00:00Z",
  };
  for (const [label, sources, sourceLimit, expectedIds] of [
    ["33 sources, limit 32", sources33, 32, expectedNewest32],
    ["65 sources, limit 32", sources65, 32, expectedNewest32From65],
    [
      "65 sources, limit 100 (capped at 64)",
      sources65,
      100,
      expectedNewest64From65,
    ],
  ]) {
    const posted = [];
    const session = makeRealSession();
    session.client = () => ({
      POST: async (_path, options) => {
        posted.push(options.body);
        return {
          response: { ok: true, status: 202 },
          data: { draft_id: "d1" },
        };
      },
      GET: async () => ({
        response: { ok: true, status: 200 },
        data: { state: "queued", queue_ahead: 0, result: null },
      }),
    });
    const view = mount(RubricAssistant, {
      session,
      companyId: "comp-1",
      positionId: `pos-${label}`,
      jds: [jd1],
      sources,
      bounds: { ...SAMPLE_BOUNDS, source_limit: sourceLimit },
      defaultJdId: jd1.id,
      disabled: false,
      onApply: () => true,
    });
    try {
      const boxes = view.findAll((n) => n.props?.role === "checkbox");
      const unchecked = boxes.filter((b) => b.props["aria-checked"] === false);
      assert.ok(
        unchecked.length > 0,
        `${label}: oldest sources start unchecked`,
      );
      assert.equal(
        unchecked[0].props.disabled,
        true,
        `${label}: unchecked box is disabled at source limit`,
      );
      view
        .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
        .props.onClick();
      await view.flush();
      await view.waitFor(() => posted.length === 1);
      assert.deepEqual(posted[0].source_ids, expectedIds, label);
    } finally {
      view.unmount();
      session.clear();
    }
  }

  // 4. CriterionAuthor opens Nâng cao when over source_limit and blocks checking a 33rd source.
  const overCriterion = makeCriterion({
    source_ids: sources33.map((s) => s.id),
  });
  const overView = mount(CriterionAuthor, {
    index: 0,
    value: overCriterion,
    change: noop,
    sources: sources33,
    bounds: { ...SAMPLE_BOUNDS, source_limit: 32 },
    disabled: false,
    weightMode: "exact",
    importance: "important",
    onImportanceChange: noop,
  });
  try {
    const fold = overView.find(
      (n) => n.props?.["data-fold"] === "criterion-advanced",
    );
    assert.equal(fold?.props["aria-expanded"], true);
  } finally {
    overView.unmount();
  }

  let currentCriterion = makeCriterion({ source_ids: expectedNewest32 });
  function CriterionHarness() {
    const [val, setVal] = HarnessReact.useState(currentCriterion);
    currentCriterion = val;
    return h(CriterionAuthor, {
      index: 0,
      value: val,
      change: setVal,
      sources: sources33,
      bounds: { ...SAMPLE_BOUNDS, source_limit: 32 },
      disabled: false,
      weightMode: "exact",
      importance: "important",
      onImportanceChange: noop,
    });
  }
  const critView = mount(CriterionHarness, {});
  try {
    critView
      .find((n) => n.props?.["data-fold"] === "criterion-advanced")
      .props.onClick();
    await critView.flush();
    const src1Box = critView.find(
      (n) =>
        n.props?.role === "checkbox" &&
        String(n.props.id).endsWith("-src-src-1"),
    );
    assert.ok(src1Box);
    assert.equal(src1Box.props["aria-checked"], false);
    assert.equal(src1Box.props.disabled, true);
    src1Box.props.onClick();
    await critView.flush();
    assert.equal(currentCriterion.source_ids.length, 32);
    assert.equal(currentCriterion.source_ids.includes("src-1"), false);
  } finally {
    critView.unmount();
  }
});
