import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const h = HarnessReact.createElement;

const hadWindow = "window" in globalThis;
if (!hadWindow) {
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
  };
}

const { useAssessmentDraft } = loadTsxModule(
  "apps/desktop/src/applications/review/use-assessment-draft.ts",
);
const { useAiProposal } = loadTsxModule(
  "apps/desktop/src/applications/review/use-ai-proposal.ts",
);
const { useCompanyWorkspace } = loadTsxModule(
  "apps/desktop/src/companies/use-workspace.ts",
);
const { ScreeningBoardPage } = loadTsxModule(
  "apps/desktop/src/screening/board.tsx",
);
const { PdfFacts, usePdfFacts } = loadTsxModule(
  "apps/desktop/src/documents/facts.tsx",
);
const { RubricAssistant } = loadTsxModule(
  "apps/desktop/src/positions/rubric-assistant.tsx",
);
const { DesktopAccess } = loadTsxModule("apps/desktop/src/companies/access.ts");
const { DefaultPoliciesPanel } = loadTsxModule(
  "apps/desktop/src/companies/default-policies.tsx",
);
const { PdfUploads } = loadTsxModule("apps/desktop/src/documents/uploads.tsx");
const { CompanyDialog, RestoreDialog } = loadTsxModule(
  "apps/desktop/src/companies/dialog.tsx",
);
const { CandidateDialog } = loadTsxModule(
  "apps/desktop/src/candidates/dialog.tsx",
);
const { AccountDialog } = loadTsxModule("apps/desktop/src/accounts/dialog.tsx");
const { PositionWorkspaceDialogs } = loadTsxModule(
  "apps/desktop/src/positions/workspace-dialogs.tsx",
);

if (!hadWindow) {
  delete globalThis.window;
}

function makeAssessmentContext(overrides = {}) {
  return {
    application_id: "app-1",
    rubric_id: "rub-1",
    rubric_version: 1,
    rubric_name: "Rubric mẫu",
    unavailable_reason: null,
    archived: false,
    current_revision: 0,
    criteria: [
      {
        key: "c1",
        title: "Kinh nghiệm",
        weight: "100",
        mandatory: false,
        mandatory_rule: null,
      },
    ],
    facts: [],
    latest: null,
    history: [],
    ai: "ready",
    ai_reason: null,
    job: null,
    proposal: null,
    ...overrides,
  };
}

function makeAssessmentResult(revision, ratings = []) {
  return {
    assessment: {
      id: `rev-${String(revision)}`,
      application_id: "app-1",
      revision,
      previous_id: revision > 1 ? `rev-${String(revision - 1)}` : null,
      rubric_definition_id: "rub-1",
      actor_id: "user-1",
      actor_login_name: "staff-1",
      created_at: "2026-12-20T10:00:00+07:00",
      total: null,
      exact_total: null,
      recommendation: "pending",
      mandatory: {},
      reasons: [],
      reason: null,
      ai_proposal_id: null,
      ratings,
    },
    replayed: false,
  };
}

function makeSessionDouble(name, handlers) {
  const identity = {
    instance_id: `inst-${name}`,
    tenant_id: `tenant-${name}`,
    user_id: `user-${name}`,
    session_id: `sess-${name}`,
    login_name: `staff-${name}`,
    role: "admin",
    expires_at: new Date(Date.now() + 3600_000).toISOString(),
  };
  let generation = 0;
  return {
    context: {
      instanceId: identity.instance_id,
      realmKey: `realm-${name}`,
      mode: "standalone",
      origin: "http://127.0.0.1:8237",
      timeoutMs: 5000,
    },
    identity: () => identity,
    ticket: () => ({ generation, instanceId: identity.instance_id }),
    isCurrent: (t) =>
      t.generation === generation && t.instanceId === identity.instance_id,
    subscribe: () => () => {},
    client: () => ({
      GET: (path, options) => handlers.GET(path, options),
      POST: (path, options) => handlers.POST(path, options),
    }),
  };
}

test("useAssessmentDraft switches repository when session prop changes and ignores aborted reloadFacts", async () => {
  const calls = [];
  const pendingGets = [];

  const sessionA = makeSessionDouble("A", {
    GET: (path, options) => {
      calls.push({ session: "A", path });
      return new Promise((resolve) => {
        pendingGets.push({ session: "A", signal: options?.signal, resolve });
      });
    },
    POST: async () => ({
      response: { ok: true, status: 201 },
      data: makeAssessmentResult(1),
    }),
  });
  const sessionB = makeSessionDouble("B", {
    GET: (path, options) => {
      calls.push({ session: "B", path });
      return new Promise((resolve) => {
        pendingGets.push({ session: "B", signal: options?.signal, resolve });
      });
    },
    POST: async () => ({
      response: { ok: true, status: 201 },
      data: makeAssessmentResult(1),
    }),
  });

  let latest;
  function Harness({ session, refreshKey }) {
    latest = useAssessmentDraft(session, "app-1", refreshKey);
    return h("div", null, latest.context?.rubric_name ?? "loading");
  }

  const view = mount(Harness, { session: sessionA, refreshKey: 0 });
  await view.flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].session, "A");

  // Resolve initial load on session A.
  pendingGets.shift().resolve({
    response: { ok: true, status: 200 },
    data: makeAssessmentContext({ rubric_name: "Rubric A" }),
  });
  await view.waitFor(() => latest.context?.rubric_name === "Rubric A");

  // Replace session prop with session B -> must fetch through session B, not pinned session A.
  view.rerender({ session: sessionB, refreshKey: 0 });
  await view.flush();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].session, "B");
  pendingGets.shift().resolve({
    response: { ok: true, status: 200 },
    data: makeAssessmentContext({ rubric_name: "Rubric B" }),
  });
  await view.waitFor(() => latest.context?.rubric_name === "Rubric B");

  // Trigger two overlapping reloadFacts calls; settle the newer one first, then the aborted older one.
  view.rerender({ session: sessionB, refreshKey: 1 });
  await view.flush();
  const staleReload = pendingGets.shift();
  view.rerender({ session: sessionB, refreshKey: 2 });
  await view.flush();
  const freshReload = pendingGets.shift();
  assert.equal(staleReload.signal.aborted, true);

  freshReload.resolve({
    response: { ok: true, status: 200 },
    data: makeAssessmentContext({ rubric_name: "Rubric Fresh" }),
  });
  await view.waitFor(() => latest.context?.rubric_name === "Rubric Fresh");

  staleReload.resolve({
    response: { ok: true, status: 200 },
    data: makeAssessmentContext({ rubric_name: "Rubric Stale" }),
  });
  await view.flush();
  assert.equal(latest.context?.rubric_name, "Rubric Fresh");

  view.unmount();
});

test("useAssessmentDraft keeps draft revision across reloadFacts and FACTS_CHANGED so save triggers 409 conflict instead of overwriting", async () => {
  const evidencePolicy = {
    levels_by_citations: [3, 4, 5],
    experience_kinds: ["work_period", "job_text"],
    skill_only_max_level: 2,
  };
  const makeFact = (id, quote) => ({
    review_id: id,
    document_id: "doc-1",
    item: 1,
    decision: "confirmed",
    kind: "work_period",
    alias: null,
    value: quote,
    quote,
    page: 1,
  });
  const baseFacts = [
    makeFact("f1", "2020-2022 Python"),
    makeFact("f2", "2022-2024 Backend"),
    makeFact("f3", "2024-2026 Tech Lead"),
  ];
  const nextFacts = [...baseFacts, makeFact("f4", "2025-2026 Architecture")];
  const makeRevContext = (revision, python, sql, facts = baseFacts) =>
    makeAssessmentContext({
      current_revision: revision,
      reviewable_facts: 0,
      evidence_policy: evidencePolicy,
      criteria: [
        {
          key: "python",
          title: "Python",
          weight: "50",
          mandatory: false,
          mandatory_rule: null,
        },
        {
          key: "sql",
          title: "SQL",
          weight: "50",
          mandatory: false,
          mandatory_rule: null,
        },
      ],
      facts,
      history: [
        {
          id: `rev-${String(revision)}`,
          revision,
          ratings: [
            {
              criterion_key: "python",
              level: python,
              evidence_confirmed: true,
              evidence: facts,
            },
            {
              criterion_key: "sql",
              level: sql,
              evidence_confirmed: true,
              evidence: facts,
            },
          ],
        },
      ],
    });

  // Case 1: reloadFacts triggered by refreshKey receives revision 2 while draft is based on revision 1.
  let serverRevision = 1;
  let serverContext = makeRevContext(1, 4, 4, baseFacts);
  const postedA = [];
  const sessionA = makeSessionDouble("conflict-a", {
    GET: async () => ({
      response: { ok: true, status: 200 },
      data: serverContext,
    }),
    POST: async (_path, options) => {
      postedA.push(options.body);
      if (options.body.expected_revision !== serverRevision) {
        return {
          response: { ok: false, status: 409 },
          error: {
            code: "ASSESSMENT_REVISION_CONFLICT",
            message: "Đánh giá đã có phiên bản mới.",
          },
        };
      }
      return {
        response: { ok: true, status: 201 },
        data: makeAssessmentResult(serverRevision + 1),
      };
    },
  });

  let latest;
  function Harness({ session, refreshKey }) {
    latest = useAssessmentDraft(session, "app-1", refreshKey);
    return h(
      "div",
      null,
      `${String(latest.context?.current_revision ?? -1)}:${String(latest.conflictCount)}`,
    );
  }

  const viewA = mount(Harness, { session: sessionA, refreshKey: 0 });
  try {
    await viewA.waitFor(() => latest.context?.current_revision === 1);
    assert.equal(latest.draft.python.level, 4);
    assert.equal(latest.draft.sql.level, 4);

    latest.setLevel("python", 5);
    latest.setReason("Cập nhật điểm Python");
    await viewA.flush();
    assert.equal(latest.draft.python.level, 5);
    assert.equal(latest.reason, "Cập nhật điểm Python");

    // Another staff member saves revision 2 (sql = 2), then local fact review triggers reloadFacts.
    serverRevision = 2;
    serverContext = makeRevContext(2, 4, 2, nextFacts);
    viewA.rerender({ session: sessionA, refreshKey: 1 });
    await viewA.waitFor(() => latest.context?.facts.length === 4);

    assert.equal(latest.context.current_revision, 1);
    assert.equal(latest.draft.python.level, 5);
    assert.equal(latest.draft.sql.level, 4);
    assert.equal(latest.reason, "Cập nhật điểm Python");
    assert.equal(latest.conflict, false);

    await latest.save();
    await viewA.flush();

    assert.equal(postedA.length, 1);
    assert.equal(postedA[0].expected_revision, 1);
    assert.equal(latest.conflict, true);
    assert.equal(latest.conflictCount, 1);
    assert.equal(latest.reason, "");
    assert.equal(latest.context.current_revision, 2);
    assert.equal(latest.draft.python.level, 4);
    assert.equal(latest.draft.sql.level, 2);
  } finally {
    viewA.unmount();
  }

  // Case 2: save() gets 422 FACTS_CHANGED, reloadFacts receives revision 2, next save() still detects conflict.
  let revB = 1;
  let contextB = makeRevContext(1, 4, 4, baseFacts);
  let failEvidenceOnce = true;
  const postedB = [];
  const sessionB = makeSessionDouble("conflict-b", {
    GET: async () => ({
      response: { ok: true, status: 200 },
      data: contextB,
    }),
    POST: async (_path, options) => {
      postedB.push(options.body);
      if (failEvidenceOnce) {
        failEvidenceOnce = false;
        return {
          response: { ok: false, status: 422 },
          error: {
            code: "ASSESSMENT_EVIDENCE_REQUIRED",
            message: "Cần cập nhật bằng chứng trước khi lưu.",
          },
        };
      }
      if (options.body.expected_revision !== revB) {
        return {
          response: { ok: false, status: 409 },
          error: {
            code: "ASSESSMENT_REVISION_CONFLICT",
            message: "Đánh giá đã có phiên bản mới.",
          },
        };
      }
      return {
        response: { ok: true, status: 201 },
        data: makeAssessmentResult(revB + 1),
      };
    },
  });

  const viewB = mount(Harness, { session: sessionB, refreshKey: 0 });
  try {
    await viewB.waitFor(() => latest.context?.current_revision === 1);
    latest.setLevel("python", 5);
    latest.setReason("Bổ sung lý do");
    await viewB.flush();

    revB = 2;
    contextB = makeRevContext(2, 4, 2, nextFacts);
    await latest.save();
    await viewB.flush();

    assert.equal(postedB.length, 1);
    assert.equal(postedB[0].expected_revision, 1);
    assert.equal(latest.context.current_revision, 1);
    assert.equal(latest.context.facts.length, 4);
    assert.equal(latest.conflict, false);
    assert.equal(latest.message, "Cần cập nhật bằng chứng trước khi lưu.");

    await latest.save();
    await viewB.flush();

    assert.equal(postedB.length, 2);
    assert.equal(postedB[1].expected_revision, 1);
    assert.equal(latest.conflict, true);
    assert.equal(latest.conflictCount, 1);
    assert.equal(latest.reason, "");
    assert.equal(latest.context.current_revision, 2);
    assert.equal(latest.draft.sql.level, 2);
  } finally {
    viewB.unmount();
  }
});

test("useCompanyWorkspace switches CompanyRepository when session prop changes", async () => {
  const listSessions = [];
  const makeCompanySession = (name) => {
    let sessionRef;
    sessionRef = makeSessionDouble(name, {
      GET: async (path) => {
        if (path === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: sessionRef.identity(),
              permissions: ["company.read", "company.write"],
            },
          };
        }
        if (path === "/staff/v1/companies") {
          listSessions.push(name);
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after: null,
              constraints: { max_page_size: 50 },
            },
          };
        }
        if (path === "/staff/v1/companies/owners") {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after: null },
          };
        }
        throw new Error(`Unexpected GET ${path}`);
      },
      POST: async () => ({ response: { ok: true, status: 200 }, data: {} }),
    });
    return sessionRef;
  };

  const sessionA = makeCompanySession("A");
  const sessionB = makeCompanySession("B");

  function Harness({ session }) {
    const ws = useCompanyWorkspace({
      session,
      selectedId: null,
      onSelect: () => {},
      blocked: false,
    });
    return h("div", null, ws.loading ? "loading" : "ready");
  }

  const view = mount(Harness, { session: sessionA });
  await view.waitFor(() => listSessions.includes("A"));

  // Switch to sessionB: repository must switch to sessionB and query list on sessionB.
  view.rerender({ session: sessionB });
  await view.waitFor(() => listSessions.includes("B"));
  assert.deepEqual(listSessions, ["A", "B"]);
  view.unmount();
});

test("useAiProposal prevents double-submit, resets idempotency key on app switch, and reports post-completed latestAi failure accurately", async () => {
  const requests = [];
  let failLatestAfterComplete = false;
  let resolveRequest;

  const repository = {
    requestAi: (applicationId, key, signal) => {
      requests.push({ applicationId, key, signal });
      return new Promise((resolve) => {
        resolveRequest = resolve;
      });
    },
    latestAi: async () => {
      if (failLatestAfterComplete) {
        throw new Error("network hiccup");
      }
      return { job: null, proposal: null, busy: null };
    },
    context: async () => makeAssessmentContext(),
  };

  const session = makeSessionDouble("AI", {
    GET: async () => ({ response: { ok: true, status: 200 }, data: {} }),
    POST: async () => ({ response: { ok: true, status: 200 }, data: {} }),
  });

  let latest;
  function Harness({ appId }) {
    latest = useAiProposal({
      session,
      repository,
      applicationId: appId,
      context: makeAssessmentContext({ application_id: appId }),
      editable: true,
    });
    return h("div", null, latest.notice ?? latest.state);
  }

  const view = mount(Harness, { appId: "app-1" });
  await view.flush();

  // 1. Rapid double-click in same tick -> only ONE requestAi call.
  const firstRun = latest.run();
  const secondRun = latest.run();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].applicationId, "app-1");

  // 2. Switching applicationId mid-flight aborts old request and resets pendingKey.
  view.rerender({ appId: "app-2" });
  await view.flush();
  assert.equal(requests[0].signal.aborted, true);
  resolveRequest({ id: "job-old", state: "queued" });
  await Promise.all([firstRun, secondRun]);
  await view.flush();

  // New run on app-2 must use a fresh idempotency key (never app-1's key).
  failLatestAfterComplete = true;
  const runB = latest.run();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].applicationId, "app-2");
  assert.notEqual(requests[1].key, requests[0].key);

  // 3. Job completes immediately, but follow-up latestAi fails transiently -> accurate completed notice.
  resolveRequest({ id: "job-2", state: "completed" });
  await runB;
  await view.flush();
  assert.ok(
    latest.notice?.includes("AI đã chạy xong"),
    `Expected completed-job notice, got: ${String(latest.notice)}`,
  );
  assert.equal(latest.notice?.includes("Chưa khởi chạy"), false);

  view.unmount();
});

test("usePdfFacts hides stale document data on documentId switch and aborts old requests on switch or unmount", async () => {
  const pending = [];
  const session = makeSessionDouble("Facts", {
    GET: (_path, options) =>
      new Promise((resolve) => {
        pending.push({
          docId: options?.params?.path?.document_id,
          signal: options?.signal,
          resolve,
        });
      }),
    POST: async () => ({ response: { ok: true, status: 200 }, data: {} }),
  });
  const target = { candidate_id: "cand-1", revision: 1 };

  let latest = null;
  function Harness({ documentId }) {
    latest = usePdfFacts({ session, target, documentId });
    return h(
      "div",
      null,
      latest.count === null ? "null" : String(latest.count),
    );
  }

  const view = mount(Harness, { documentId: "doc-1" });
  await view.flush();
  const req1 = pending.shift();
  assert.equal(req1.docId, "doc-1");

  // Switching documentId while req1 is still pending aborts req1 and clears any count/list.
  view.rerender({ documentId: "doc-2" });
  await view.flush();
  const req2 = pending.shift();
  assert.equal(req1.signal.aborted, true);
  assert.equal(req2.docId, "doc-2");
  assert.equal(latest.list, null);
  assert.equal(latest.count, null);

  // Stale aborted req1 resolves late with doc-1 facts -> MUST NOT appear for doc-2.
  req1.resolve({
    response: { ok: true, status: 200 },
    data: {
      document_id: "doc-1",
      version_number: 1,
      facts: [
        {
          item: 1,
          assertion: { kind: "skill", quote: "Cũ", locator: { page: 1 } },
          history: [],
        },
      ],
    },
  });
  await new Promise((r) => setTimeout(r, 0));
  await view.flush();
  assert.equal(latest.list, null);
  assert.equal(latest.count, null);

  // Active req2 resolves -> doc-2 facts appear.
  req2.resolve({
    response: { ok: true, status: 200 },
    data: {
      document_id: "doc-2",
      version_number: 2,
      facts: [1, 2, 3].map((item) => ({
        item,
        assertion: {
          kind: "skill",
          quote: `Mới ${String(item)}`,
          locator: { page: 1 },
        },
        history: [],
      })),
    },
  });
  await view.waitFor(() => latest.count === 3);
  assert.equal(latest.list?.document_id, "doc-2");

  // Switching to doc-3 then unmounting aborts req3.
  view.rerender({ documentId: "doc-3" });
  await view.flush();
  const req3 = pending.shift();
  assert.equal(req3.docId, "doc-3");
  assert.equal(req3.signal.aborted, false);
  view.unmount();
  assert.equal(req3.signal.aborted, true);
});

test("ScreeningBoardPage clears stale source board when switching from rescore run to normal run and ignores aborted source rejections", async () => {
  const makeBoard = (id, source, items) => ({
    run: {
      id,
      title: `Lượt ${id}`,
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      company_id: "comp-1",
      rubric_version: source ? 2 : 1,
      created_at: "2026-10-20T09:00:00Z",
      source,
    },
    partial_rule: { min_weight_percent: 60, min_known: 2 },
    ai_ms_per_cv: null,
    newer_rubric: null,
    items,
  });

  const makeRow = (appId, candName, score) => ({
    application_id: appId,
    candidate_id: `cand-${appId}`,
    candidate_name: candName,
    stage: "received",
    integrity: { count: 0, codes: [] },
    rubric_version: 2,
    rubric_matches_run: true,
    document: {
      document_id: `doc-${appId}`,
      upload: "ready",
      extraction: "complete",
    },
    confirmed: null,
    confirmed_elsewhere: null,
    ai_job: {
      id: `job-${appId}`,
      state: "completed",
      created_at: "2026-10-20T09:00:00Z",
      started_at: "2026-10-20T09:00:00Z",
      finished_at: "2026-10-20T09:01:00Z",
      step: null,
      step_started_at: null,
      error_code: null,
      error_message: null,
    },
    pinned_job: null,
    ai_proposal: {
      id: `prop-${appId}`,
      created_at: "2026-10-20T09:01:00Z",
      state: "ready",
      mandatory_state: "met",
    },
    ai_estimate: {
      total: score,
      mandatory_state: "met",
      recommendation: "shortlist",
    },
    ai_partial_estimate: null,
    ai_coverage: null,
  });

  const sourceDeferred = [];
  let session;
  session = makeSessionDouble("Board", {
    GET: (path, options) => {
      if (path === "/staff/v1/access") {
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
          },
        });
      }
      if (path === "/staff/v1/screening-runs/{run_id}/board") {
        const runId = options?.params?.path?.run_id;
        if (runId === "run-rescore") {
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: makeBoard(
              "run-rescore",
              { id: "run-source", title: "Lượt gốc", rubric_version: 1 },
              [
                makeRow("app-1", "Nguyễn Văn A", 90),
                makeRow("app-2", "Trần Thị B", 60),
              ],
            ),
          });
        }
        if (runId === "run-source") {
          return new Promise((resolve, reject) => {
            sourceDeferred.push({
              signal: options?.signal,
              resolve: () =>
                resolve({
                  response: { ok: true, status: 200 },
                  data: makeBoard("run-source", null, [
                    makeRow("app-2", "Trần Thị B", 95),
                    makeRow("app-1", "Nguyễn Văn A", 50),
                  ]),
                }),
              reject,
            });
          });
        }
        if (runId === "run-normal") {
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: makeBoard("run-normal", null, [
              makeRow("app-1", "Nguyễn Văn A", 90),
              makeRow("app-2", "Trần Thị B", 60),
            ]),
          });
        }
      }
      return Promise.resolve({ response: { ok: true, status: 200 }, data: {} });
    },
    POST: async () => ({ response: { ok: true, status: 200 }, data: {} }),
  });

  const hadDocument = "document" in globalThis;
  const prevDocument = globalThis.document;
  if (!globalThis.document) {
    globalThis.document = {
      addEventListener() {},
      removeEventListener() {},
      hidden: false,
    };
  }
  const prevDocAdd = globalThis.document.addEventListener;
  const prevDocRemove = globalThis.document.removeEventListener;
  const prevHidden = globalThis.document.hidden;
  globalThis.document.addEventListener = () => {};
  globalThis.document.removeEventListener = () => {};
  globalThis.document.hidden = false;

  const view = mount(ScreeningBoardPage, {
    session,
    runId: "run-rescore",
    blocked: false,
    pollMs: 5000,
    aiQueueOrder: "fifo",
  });
  try {
    await view.waitFor(() => sourceDeferred.length === 1);
    sourceDeferred.shift().resolve();
    await view.waitFor(
      () =>
        view.text().includes("Lượt run-rescore") &&
        view.text().includes("Lên 1 bậc") &&
        view.text().includes("Xuống 1 bậc"),
    );

    // Switch to an ordinary run (source: null) -> must clear stale source rank diffs!
    view.rerender({
      session,
      runId: "run-normal",
      blocked: false,
      pollMs: 5000,
      aiQueueOrder: "fifo",
    });
    await view.waitFor(() => view.text().includes("Lượt run-normal"));
    assert.equal(view.text().includes("Lên 1 bậc"), false);
    assert.equal(view.text().includes("Xuống 1 bậc"), false);

    // Switching back and aborting mid-flight while blocked flips true must not crash or apply stale source.
    view.rerender({
      session,
      runId: "run-rescore",
      blocked: false,
      pollMs: 5000,
      aiQueueOrder: "fifo",
    });
    await view.waitFor(() => sourceDeferred.length === 1);
    const abortedReq = sourceDeferred.shift();
    view.rerender({
      session,
      runId: "run-rescore",
      blocked: true,
      pollMs: 5000,
      aiQueueOrder: "fifo",
    });
    await view.flush();
    assert.equal(abortedReq.signal.aborted, true);
    abortedReq.reject(new DOMException("Aborted", "AbortError"));
    await view.flush();
  } finally {
    view.unmount();
    if (!hadDocument) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDocument;
      globalThis.document.addEventListener = prevDocAdd;
      globalThis.document.removeEventListener = prevDocRemove;
      globalThis.document.hidden = prevHidden;
    }
  }
});

test("ScreeningBoardPage recovers write permissions after transient /staff/v1/access 503 via board poll and explicit retry, while keeping real 403 locked", async () => {
  const makeBoard = (id) => ({
    run: {
      id,
      title: `Lượt ${id}`,
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      company_id: "comp-1",
      rubric_version: 1,
      created_at: "2026-10-20T09:00:00Z",
      source: null,
    },
    partial_rule: { min_weight_percent: 60, min_known: 2 },
    ai_ms_per_cv: null,
    newer_rubric: { rubric_version: 2, rescore_run_id: null },
    items: [
      {
        application_id: "app-1",
        candidate_id: "cand-1",
        candidate_name: "Nguyễn Văn A",
        added_at: "2026-10-20T09:00:00Z",
        stage: "received",
        integrity: { count: 0, codes: [] },
        rubric_version: 1,
        rubric_matches_run: true,
        document: {
          document_id: "doc-1",
          upload: "ready",
          extraction: "complete",
        },
        confirmed: null,
        confirmed_elsewhere: null,
        ai_job: null,
        pinned_job: null,
        ai_proposal: null,
        ai_estimate: null,
        ai_partial_estimate: null,
        ai_coverage: null,
      },
    ],
  });

  const hadDocument = "document" in globalThis;
  const prevDocument = globalThis.document;
  if (!globalThis.document) {
    globalThis.document = {
      addEventListener() {},
      removeEventListener() {},
      hidden: false,
    };
  }
  const prevDocAdd = globalThis.document.addEventListener;
  const prevDocRemove = globalThis.document.removeEventListener;
  const prevHidden = globalThis.document.hidden;
  globalThis.document.addEventListener = () => {};
  globalThis.document.removeEventListener = () => {};
  globalThis.document.hidden = false;

  try {
    // Scenario 1: Both /staff/v1/access and board fail with 503 on first load, then succeed.
    let accessCalls1 = 0;
    let boardCalls1 = 0;
    let session1;
    session1 = makeSessionDouble("AccessPoll", {
      GET: (path) => {
        if (path === "/staff/v1/access") {
          accessCalls1 += 1;
          if (accessCalls1 === 1) {
            return Promise.resolve({
              response: { ok: false, status: 503 },
              error: { code: "SERVICE_UNAVAILABLE", message: "Tạm bận." },
            });
          }
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: {
              identity: session1.identity(),
              permissions: ["candidate.read", "candidate.write"],
            },
          });
        }
        if (path === "/staff/v1/screening-runs/{run_id}/board") {
          boardCalls1 += 1;
          if (boardCalls1 === 1) {
            return Promise.resolve({
              response: { ok: false, status: 503 },
              error: { code: "DATABASE_UNAVAILABLE", message: "Tạm bận." },
            });
          }
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: makeBoard("run-access-1"),
          });
        }
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {},
        });
      },
      POST: async () => ({ response: { ok: true, status: 200 }, data: {} }),
    });

    const view1 = mount(ScreeningBoardPage, {
      session: session1,
      runId: "run-access-1",
      blocked: false,
      pollMs: 20,
      aiQueueOrder: "fifo",
    });
    try {
      await view1.waitFor(
        () =>
          accessCalls1 >= 2 &&
          view1.text().includes("Chạy AI") &&
          view1.text().includes("Xem thứ tự theo tiêu chí mới"),
      );
      assert.ok(accessCalls1 >= 2);
      assert.ok(view1.text().includes("Chạy AI"));
      assert.ok(view1.text().includes("Xem thứ tự theo tiêu chí mới"));
    } finally {
      view1.unmount();
    }

    // Scenario 2: Board succeeds immediately, /staff/v1/access keeps failing 503 -> notice + "Thử lại" restores write actions.
    let accessCalls2 = 0;
    let accessUp = false;
    let session2;
    session2 = makeSessionDouble("AccessRetry", {
      GET: (path) => {
        if (path === "/staff/v1/access") {
          accessCalls2 += 1;
          if (!accessUp) {
            return Promise.resolve({
              response: { ok: false, status: 503 },
              error: { code: "SERVICE_UNAVAILABLE", message: "Tạm bận." },
            });
          }
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: {
              identity: session2.identity(),
              permissions: ["candidate.read", "candidate.write"],
            },
          });
        }
        if (path === "/staff/v1/screening-runs/{run_id}/board") {
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: makeBoard("run-access-2"),
          });
        }
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {},
        });
      },
      POST: async () => ({ response: { ok: true, status: 200 }, data: {} }),
    });

    const view2 = mount(ScreeningBoardPage, {
      session: session2,
      runId: "run-access-2",
      blocked: false,
      pollMs: 5000,
      aiQueueOrder: "fifo",
    });
    try {
      await view2.waitFor(
        () =>
          view2.text().includes("Lượt run-access-2") &&
          view2.text().includes("Chưa xác minh được quyền thao tác"),
      );
      assert.equal(view2.text().includes("Chạy AI"), false);
      assert.equal(
        view2.text().includes("Xem thứ tự theo tiêu chí mới"),
        false,
      );
      const retryBtn = view2.find(
        (n) => n.type === "button" && n.text().trim() === "Thử lại",
      );
      assert.ok(retryBtn);
      accessUp = true;
      retryBtn.props.onClick();
      await view2.flush();
      await view2.waitFor(
        () =>
          accessCalls2 >= 2 &&
          view2.text().includes("Chạy AI") &&
          view2.text().includes("Xem thứ tự theo tiêu chí mới"),
      );
      assert.equal(
        view2.text().includes("Chưa xác minh được quyền thao tác"),
        false,
      );
    } finally {
      view2.unmount();
    }

    // Scenario 3: Real 403 locks write actions without showing a transient retry notice.
    let accessCalls3 = 0;
    const session3 = makeSessionDouble("AccessDenied", {
      GET: (path) => {
        if (path === "/staff/v1/access") {
          accessCalls3 += 1;
          return Promise.resolve({
            response: { ok: false, status: 403 },
            error: { code: "ACCESS_DENIED", message: "Không có quyền." },
          });
        }
        if (path === "/staff/v1/screening-runs/{run_id}/board") {
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: makeBoard("run-access-3"),
          });
        }
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {},
        });
      },
      POST: async () => ({ response: { ok: true, status: 200 }, data: {} }),
    });

    const view3 = mount(ScreeningBoardPage, {
      session: session3,
      runId: "run-access-3",
      blocked: false,
      pollMs: 20,
      aiQueueOrder: "fifo",
    });
    try {
      await view3.waitFor(() => view3.text().includes("Lượt run-access-3"));
      await new Promise((resolve) => setTimeout(resolve, 60));
      await view3.flush();
      assert.equal(accessCalls3, 1);
      assert.equal(view3.text().includes("Chạy AI"), false);
      assert.equal(
        view3.text().includes("Chưa xác minh được quyền thao tác"),
        false,
      );
    } finally {
      view3.unmount();
    }
  } finally {
    if (!hadDocument) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDocument;
      globalThis.document.addEventListener = prevDocAdd;
      globalThis.document.removeEventListener = prevDocRemove;
      globalThis.document.hidden = prevHidden;
    }
  }
});

test("PdfFacts finishes confirmAll and submit notifications after unmount without issuing further GETs", async () => {
  const factList = (items) => ({
    extraction_id: "ext-1",
    facts: items.map((item) => ({
      item,
      assertion: {
        kind: "skill",
        alias: null,
        polarity: "asserted",
        quote: `Quote ${String(item)}`,
        locator: { page: 1 },
      },
      history: [],
    })),
  });

  const pendingPosts = [];
  const pendingGets = [];
  let getCount = 0;
  let changed = 0;
  const session = makeSessionDouble("Pdf", {
    GET: (_path, options) => {
      getCount += 1;
      return new Promise((resolve) => {
        pendingGets.push({ signal: options?.signal, resolve });
      });
    },
    POST: (_path, options) =>
      new Promise((resolve) => {
        pendingPosts.push({
          item: options?.params?.path?.item,
          signal: options?.signal,
          resolve,
        });
      }),
  });

  const view = mount(PdfFacts, {
    session,
    target: { candidate_id: "cand-1", revision: 1 },
    documentId: "doc-1",
    canWrite: true,
    goTo: () => {},
    onChanged: () => {
      changed += 1;
    },
    headingLevel: 3,
  });
  await view.waitFor(() => pendingGets.length === 1);
  pendingGets.shift().resolve({
    response: { ok: true, status: 200 },
    data: factList([1, 2, 3]),
  });
  await view.waitFor(() => view.text().includes("Xác nhận máy đọc đúng"));

  const confirmAllBtn = view.find(
    (n) => n.type === "button" && n.text().includes("Xác nhận máy đọc đúng"),
  );
  assert.ok(confirmAllBtn);
  confirmAllBtn.props.onClick();
  await view.waitFor(() => pendingPosts.length === 1);
  assert.equal(pendingPosts[0].item, 1);
  assert.equal(pendingPosts[0].signal, undefined);

  // Unmount mid-loop: confirmAll keeps posting items 2 & 3, notifies onChanged once, and issues no extra GET.
  view.unmount();
  pendingPosts[0].resolve({ response: { ok: true, status: 200 }, data: {} });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(pendingPosts.length, 2);
  assert.equal(pendingPosts[1].item, 2);
  assert.equal(pendingPosts[1].signal, undefined);

  pendingPosts[1].resolve({ response: { ok: true, status: 200 }, data: {} });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(pendingPosts.length, 3);
  assert.equal(pendingPosts[2].item, 3);
  assert.equal(pendingPosts[2].signal, undefined);

  pendingPosts[2].resolve({ response: { ok: true, status: 200 }, data: {} });
  await new Promise((r) => setTimeout(r, 10));
  const postedItems = pendingPosts.map((p) => p.item);
  assert.deepEqual(postedItems, [1, 2, 3]);
  assert.equal(changed, 1);
  assert.equal(getCount, 1);

  // Single-fact submit and FACT_REVISION_CONFLICT also notify onChanged even after unmount.
  for (const outcome of [
    { response: { ok: true, status: 200 }, data: {} },
    {
      response: { ok: false, status: 409 },
      error: { code: "FACT_REVISION_CONFLICT", message: "Conflict" },
    },
  ]) {
    const startPosts = pendingPosts.length;
    const startGets = getCount;
    const startChanged = changed;
    const singleView = mount(PdfFacts, {
      session,
      target: { candidate_id: "cand-1", revision: 1 },
      documentId: "doc-1",
      canWrite: true,
      goTo: () => {},
      onChanged: () => {
        changed += 1;
      },
      headingLevel: 3,
    });
    await singleView.waitFor(() => pendingGets.length === 1);
    pendingGets.shift().resolve({
      response: { ok: true, status: 200 },
      data: factList([1]),
    });
    await singleView.waitFor(() =>
      singleView.find(
        (n) =>
          n.type === "button" &&
          String(n.props["aria-label"] ?? "").startsWith("Đúng:"),
      ),
    );
    singleView
      .find(
        (n) =>
          n.type === "button" &&
          String(n.props["aria-label"] ?? "").startsWith("Đúng:"),
      )
      .props.onClick();
    await singleView.waitFor(() => pendingPosts.length === startPosts + 1);
    assert.equal(pendingPosts[startPosts].signal, undefined);
    singleView.unmount();
    pendingPosts[startPosts].resolve(outcome);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(changed, startChanged + 1);
    assert.equal(getCount, startGets + 1);
  }
});

test("RubricAssistant prevents double-submit and aborts in-flight draft POST on unmount", async () => {
  const postCalls = [];
  const session = makeSessionDouble("Rubric", {
    GET: async () => ({ response: { ok: true, status: 200 }, data: {} }),
    POST: (_path, options) =>
      new Promise((resolve) => {
        postCalls.push({
          positionId: options?.params?.path?.position_id,
          signal: options?.signal,
          resolve,
        });
      }),
  });

  const jds = [
    {
      id: "jd-1",
      version_number: 1,
      status: "approved",
      summary: "JD mẫu",
      content: "Nội dung JD",
      created_at: "2026-10-20T09:00:00Z",
    },
  ];

  const view = mount(RubricAssistant, {
    session,
    companyId: "comp-1",
    positionId: "pos-1",
    jds,
    sources: [],
    defaultJdId: "jd-1",
    disabled: false,
    onApply: () => true,
  });
  await view.flush();

  const textarea = view.find((n) => n.type === "textarea");
  assert.ok(textarea);
  textarea.props.onChange({
    target: { value: "Ưu tiên kinh nghiệm PostgreSQL" },
  });
  await view.flush();

  const sendBtn = view.find(
    (n) => n.type === "button" && n.text().includes("Để AI soạn"),
  );
  assert.ok(sendBtn);
  // Rapid double-click in same tick -> only ONE POST call.
  sendBtn.props.onClick();
  sendBtn.props.onClick();
  await view.flush();
  assert.equal(postCalls.length, 1);
  assert.equal(postCalls[0].positionId, "pos-1");

  // Callers mount RubricAssistant with key={position.id}, so switching positions unmounts & remounts.
  view.unmount();
  assert.equal(postCalls[0].signal.aborted, true);
  postCalls[0].resolve({
    response: { ok: true, status: 201 },
    data: { draft_id: "draft-stale" },
  });
  const view2 = mount(RubricAssistant, {
    session,
    companyId: "comp-1",
    positionId: "pos-2",
    jds,
    sources: [],
    defaultJdId: "jd-1",
    disabled: false,
    onApply: () => true,
  });
  await view2.flush();
  assert.equal(view2.text().includes("draft-stale"), false);
  view2.unmount();
});

test("useAiProposal resets proposal, job, and notices across applicationId switch", async () => {
  const session = makeSessionDouble("AiSwitch", {
    GET: async () => ({ response: { ok: true, status: 200 }, data: {} }),
    POST: async () => ({ response: { ok: true, status: 200 }, data: {} }),
  });

  const job1 = { id: "job-1", state: "completed", error_code: null };
  const prop1 = {
    id: "prop-1",
    job_id: "job-1",
    created_at: "2026-10-20T09:00:00Z",
    source: {
      state: "unavailable",
      document_id: "doc-1",
      version_number: 1,
    },
    criteria: [],
    findings: [],
    questions: [],
  };

  const repository = {
    requestAi: async () => {
      throw new Error("network down");
    },
    latestAi: async (applicationId) =>
      applicationId === "app-1"
        ? { job: job1, proposal: prop1, busy: null }
        : { job: null, proposal: null, busy: null },
    context: async (applicationId) =>
      makeAssessmentContext({ application_id: applicationId }),
  };

  let latest;
  function Harness({ appId, ctx }) {
    latest = useAiProposal({
      session,
      repository,
      applicationId: appId,
      context: ctx,
      editable: true,
    });
    return h("div", null, latest.proposal?.id ?? "none");
  }

  const ctx1 = makeAssessmentContext({
    application_id: "app-1",
    job: job1,
    proposal: prop1,
  });
  const ctx2 = makeAssessmentContext({
    application_id: "app-2",
    job: null,
    proposal: null,
  });

  const view = mount(Harness, { appId: "app-1", ctx: ctx1 });
  await view.waitFor(() => latest.proposal?.id === "prop-1");

  // Populate both quotes.notice (unavailable CV source) and run notice (failed start).
  latest.quotes.open(1, "trích dẫn");
  await latest.run();
  await view.flush();
  assert.ok(latest.quotes.notice);
  assert.ok(latest.notice);

  // Switch to app-2 -> app-1's proposal, job, and notices are all cleared.
  view.rerender({ appId: "app-2", ctx: ctx2 });
  await view.flush();
  assert.equal(latest.proposal, null);
  assert.equal(latest.job, null);
  assert.equal(latest.quotes.notice, null);
  assert.equal(latest.notice, null);
  view.unmount();
});

test("useAssessmentDraft, PdfFacts, and RubricAssistant clear stale cross-target state on switch", async () => {
  // 1. useAssessmentDraft clears context, draft, reason, and hints when session switches and load fails.
  const sessionA = makeSessionDouble("DraftA", {
    GET: async () => ({
      response: { ok: true, status: 200 },
      data: makeAssessmentContext({ rubric_name: "Rubric A" }),
    }),
    POST: async () => ({
      response: { ok: true, status: 201 },
      data: makeAssessmentResult(1),
    }),
  });
  const sessionB = makeSessionDouble("DraftB", {
    GET: async () => ({
      response: { ok: false, status: 503 },
      error: { code: "UNAVAILABLE", message: "Mất kết nối B." },
    }),
    POST: async () => ({
      response: { ok: true, status: 201 },
      data: makeAssessmentResult(1),
    }),
  });
  let draftState;
  function DraftHarness({ session }) {
    draftState = useAssessmentDraft(session, "app-1", 0);
    return h("div", null, draftState.context?.rubric_name ?? "empty");
  }
  const draftView = mount(DraftHarness, { session: sessionA });
  await draftView.waitFor(() => draftState.context?.rubric_name === "Rubric A");
  draftState.setReason("Lý do ở phiên A");
  await draftView.flush();
  assert.equal(draftState.reason, "Lý do ở phiên A");

  draftView.rerender({ session: sessionB });
  await draftView.waitFor(() => draftState.message === "Mất kết nối B.");
  assert.equal(draftState.context, null);
  assert.equal(draftState.reason, "");
  assert.deepEqual(draftState.draft, {});
  draftView.unmount();

  // 2. PdfFacts clears doc-1 facts immediately when switching to doc-2 (even if doc-2 load fails).
  const pdfSession = makeSessionDouble("PdfSwitch", {
    GET: async (_path, options) => {
      if (options?.params?.path?.document_id === "doc-1") {
        return {
          response: { ok: true, status: 200 },
          data: {
            extraction_id: "ext-1",
            facts: [
              {
                item: 1,
                assertion: {
                  kind: "skill",
                  alias: null,
                  polarity: "asserted",
                  quote: "Kỹ năng ở hồ sơ 1",
                  locator: { page: 1 },
                },
                history: [],
              },
            ],
          },
        };
      }
      return {
        response: { ok: false, status: 503 },
        error: { code: "UNAVAILABLE", message: "Chưa tải được tài liệu 2." },
      };
    },
    POST: async () => ({ response: { ok: true, status: 200 }, data: {} }),
  });
  const pdfView = mount(PdfFacts, {
    session: pdfSession,
    target: { candidate_id: "cand-1", revision: 1 },
    documentId: "doc-1",
    canWrite: true,
    headingLevel: 3,
  });
  await pdfView.waitFor(() => pdfView.text().includes("Kỹ năng ở hồ sơ 1"));
  pdfView.rerender({
    session: pdfSession,
    target: { candidate_id: "cand-1", revision: 1 },
    documentId: "doc-2",
    canWrite: true,
    headingLevel: 3,
  });
  await pdfView.waitFor(() =>
    pdfView.text().includes("Chưa tải được tài liệu 2."),
  );
  assert.equal(pdfView.text().includes("Kỹ năng ở hồ sơ 1"), false);
  pdfView.unmount();

  // 3. RubricAssistant clears turns, pickedJdId, and previous_draft_id when switching positionId.
  const sentBodies = [];
  const rubricSession = makeSessionDouble("RubricSwitch", {
    GET: async () => ({
      response: { ok: true, status: 200 },
      data: {
        draft_id: "draft-pos-1",
        state: "completed",
        queue_ahead: 0,
        result: {
          definition: {
            criteria: [],
            scale: { min: 1, max: 5 },
            thresholds: [],
          },
          summary: "Bản nháp vị trí 1",
        },
      },
    }),
    POST: async (_path, options) => {
      sentBodies.push({
        positionId: options?.params?.path?.position_id,
        body: options?.body,
      });
      return {
        response: { ok: true, status: 201 },
        data: { draft_id: `draft-${options?.params?.path?.position_id}` },
      };
    },
  });
  const jds1 = [
    {
      id: "jd-pos-1",
      version_number: 1,
      status: "approved",
      summary: "JD 1",
      content: "Nội dung JD 1",
      created_at: "2026-10-20T09:00:00Z",
    },
  ];
  const jds2 = [
    {
      id: "jd-pos-2",
      version_number: 1,
      status: "approved",
      summary: "JD 2",
      content: "Nội dung JD 2",
      created_at: "2026-10-20T09:00:00Z",
    },
  ];
  const rubricView = mount(RubricAssistant, {
    session: rubricSession,
    companyId: "comp-1",
    positionId: "pos-1",
    jds: jds1,
    sources: [],
    defaultJdId: "jd-pos-1",
    disabled: false,
    onApply: () => true,
  });
  await rubricView.flush();
  rubricView
    .find((n) => n.type === "textarea")
    .props.onChange({ target: { value: "Yêu cầu vị trí 1" } });
  await rubricView.flush();
  rubricView
    .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
    .props.onClick();
  await rubricView.waitFor(() =>
    rubricView.text().includes("Yêu cầu vị trí 1"),
  );

  // Callers mount RubricAssistant with key={position.id}, so switching positions unmounts & remounts.
  rubricView.unmount();
  const rubricView2 = mount(RubricAssistant, {
    session: rubricSession,
    companyId: "comp-1",
    positionId: "pos-2",
    jds: jds2,
    sources: [],
    defaultJdId: "jd-pos-2",
    disabled: false,
    onApply: () => true,
  });
  await rubricView2.flush();
  assert.equal(rubricView2.text().includes("Yêu cầu vị trí 1"), false);
  rubricView2
    .find((n) => n.type === "textarea")
    .props.onChange({ target: { value: "Yêu cầu vị trí 2" } });
  await rubricView2.flush();
  rubricView2
    .find((n) => n.type === "button" && n.text().includes("Để AI soạn"))
    .props.onClick();
  await rubricView2.waitFor(() => sentBodies.length === 2);
  assert.equal(sentBodies[1].positionId, "pos-2");
  assert.equal(sentBodies[1].body.jd_id, "jd-pos-2");
  assert.equal(sentBodies[1].body.previous_draft_id, null);
  rubricView2.unmount();
});

test("ScreeningBoardPage clears source-A immediately when switching from rescore-A to rescore-B while source-B is pending or blocked", async () => {
  const makeBoard = (id, source, items) => ({
    run: {
      id,
      title: `Lượt ${id}`,
      position_id: "pos-1",
      position_title: "Kỹ sư Backend",
      company_id: "comp-1",
      rubric_version: source ? 2 : 1,
      created_at: "2026-10-20T09:00:00Z",
      source,
    },
    partial_rule: { min_weight_percent: 60, min_known: 2 },
    ai_ms_per_cv: null,
    newer_rubric: null,
    items,
  });
  const makeRow = (appId, candName, score) => ({
    application_id: appId,
    candidate_id: `cand-${appId}`,
    candidate_name: candName,
    stage: "received",
    integrity: { count: 0, codes: [] },
    rubric_version: 2,
    rubric_matches_run: true,
    document: {
      document_id: `doc-${appId}`,
      upload: "ready",
      extraction: "complete",
    },
    confirmed: null,
    confirmed_elsewhere: null,
    ai_job: {
      id: `job-${appId}`,
      state: "completed",
      created_at: "2026-10-20T09:00:00Z",
      started_at: "2026-10-20T09:00:00Z",
      finished_at: "2026-10-20T09:01:00Z",
      step: null,
      step_started_at: null,
      error_code: null,
      error_message: null,
    },
    pinned_job: null,
    ai_proposal: {
      id: `prop-${appId}`,
      created_at: "2026-10-20T09:01:00Z",
      state: "ready",
      mandatory_state: "met",
    },
    ai_estimate: {
      total: score,
      mandatory_state: "met",
      recommendation: "shortlist",
    },
    ai_partial_estimate: null,
    ai_coverage: null,
  });

  const sourceBDeferred = [];
  let session;
  session = makeSessionDouble("RescoreSwitch", {
    GET: (path, options) => {
      if (path === "/staff/v1/access") {
        return Promise.resolve({
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["candidate.read", "candidate.write"],
          },
        });
      }
      if (path === "/staff/v1/screening-runs/{run_id}/board") {
        const runId = options?.params?.path?.run_id;
        if (runId === "rescore-A") {
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: makeBoard(
              "rescore-A",
              { id: "source-A", title: "Lượt gốc A", rubric_version: 1 },
              [
                makeRow("app-1", "Nguyễn Văn A", 90),
                makeRow("app-2", "Trần Thị B", 60),
              ],
            ),
          });
        }
        if (runId === "source-A") {
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: makeBoard("source-A", null, [
              makeRow("app-2", "Trần Thị B", 95),
              makeRow("app-1", "Nguyễn Văn A", 50),
            ]),
          });
        }
        if (runId === "rescore-B") {
          return Promise.resolve({
            response: { ok: true, status: 200 },
            data: makeBoard(
              "rescore-B",
              { id: "source-B", title: "Lượt gốc B", rubric_version: 1 },
              [
                makeRow("app-1", "Nguyễn Văn A", 90),
                makeRow("app-2", "Trần Thị B", 60),
              ],
            ),
          });
        }
        if (runId === "source-B") {
          return new Promise((resolve) => {
            sourceBDeferred.push({
              resolve: () =>
                resolve({
                  response: { ok: true, status: 200 },
                  data: makeBoard("source-B", null, [
                    makeRow("app-1", "Nguyễn Văn A", 92),
                    makeRow("app-2", "Trần Thị B", 55),
                  ]),
                }),
            });
          });
        }
      }
      return Promise.resolve({ response: { ok: true, status: 200 }, data: {} });
    },
    POST: async () => ({ response: { ok: true, status: 200 }, data: {} }),
  });

  const hadDocument = "document" in globalThis;
  const prevDocument = globalThis.document;
  if (!globalThis.document) {
    globalThis.document = {
      addEventListener() {},
      removeEventListener() {},
      hidden: false,
    };
  }
  const view = mount(ScreeningBoardPage, {
    session,
    runId: "rescore-A",
    blocked: false,
    pollMs: 5000,
    aiQueueOrder: "fifo",
  });
  try {
    await view.waitFor(
      () =>
        view.text().includes("Lượt rescore-A") &&
        view.text().includes("Lên 1 bậc"),
    );

    // Switch to rescore-B while source-B is still loading -> must NOT compare against source-A!
    view.rerender({
      session,
      runId: "rescore-B",
      blocked: false,
      pollMs: 5000,
      aiQueueOrder: "fifo",
    });
    await view.waitFor(
      () =>
        view.text().includes("Lượt rescore-B") && sourceBDeferred.length === 1,
    );
    assert.equal(view.text().includes("Lên 1 bậc"), false);
    assert.equal(view.text().includes("Xuống 1 bậc"), false);

    // Once source-B resolves (same rank order as rescore-B), "Giữ nguyên" appears instead.
    sourceBDeferred.shift().resolve();
    await view.waitFor(() => view.text().includes("Giữ nguyên"));
    assert.equal(view.text().includes("Lên 1 bậc"), false);
  } finally {
    view.unmount();
    if (!hadDocument) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

test("khung-6: expired session.identity() during render or getSnapshot defers cleanup past render and avoids cross-component tearing", async () => {
  const instanceId = randomUUID();
  const realmKey = "synthetic-expiry-render";
  const identity = {
    instance_id: instanceId,
    tenant_id: randomUUID(),
    user_id: randomUUID(),
    session_id: randomUUID(),
    login_name: "synthetic-admin",
    role: "admin",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.setHeader("Content-Type", "application/json");
      if (request.url === "/auth/v1/instance") {
        response.end(
          JSON.stringify({
            version: "auth-v1",
            instance_id: instanceId,
            realm: "local",
            realm_key: realmKey,
            state: "initialized",
          }),
        );
        return;
      }
      if (request.url === "/auth/v1/login") {
        response.end(
          JSON.stringify({
            token: "synthetic-expiry-token",
            identity,
          }),
        );
        return;
      }
      if (request.url === "/auth/v1/logout") {
        response.end(JSON.stringify({ committed: true }));
        return;
      }
      response.statusCode = 404;
      response.end("{}");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const realDateNow = Date.now;
  let access;
  let view;
  let unsubSession = () => {};
  let unsubAccess = () => {};
  try {
    access = new DesktopAccess({
      profile: "test",
      realm_key: realmKey,
      execution_mode: "standalone",
      api_origin: `http://127.0.0.1:${String(port)}`,
      request_timeout_ms: 1000,
      company_ui: { session_recheck_ms: 60_000 },
    });
    await access.initialize();
    await access.login("synthetic-admin", "SYNTHETIC mật khẩu hợp lệ 01");
    assert.equal(access.snapshot().state, "active");
    const ticket = access.session.ticket();

    let inRender = false;
    let notifiedDuringRender = 0;
    let toreDuringRender = 0;

    unsubSession = access.session.subscribe(() => {
      if (inRender) notifiedDuringRender += 1;
    });
    unsubAccess = access.subscribe(() => {
      if (inRender) notifiedDuringRender += 1;
    });

    function AfterChild({ access: currentAccess, snapBefore, tick }) {
      if (currentAccess.snapshot().state !== snapBefore.state) {
        toreDuringRender += 1;
      }
      return h("span", null, `${snapBefore.state}:${String(tick)}`);
    }

    function Probe({ access: currentAccess, tick }) {
      const snapBefore = currentAccess.snapshot();
      return h(
        PdfUploads,
        { session: currentAccess.session, progressIntervalMs: 60_000 },
        h(DefaultPoliciesPanel, { access: currentAccess }),
        h(AfterChild, { access: currentAccess, snapBefore, tick }),
      );
    }

    view = mount(Probe, { access, tick: 0 });
    await view.flush();
    assert.equal(view.text().includes("active:0"), true);

    const pastExpiry = Date.parse(identity.expires_at) + 1;
    Date.now = () => pastExpiry;

    inRender = true;
    try {
      view.rerender({ access, tick: 1 });
    } finally {
      inRender = false;
    }

    assert.equal(
      notifiedDuringRender,
      0,
      "expired identity() read in getSnapshot must not fire subscribers synchronously during render",
    );
    assert.equal(
      toreDuringRender,
      0,
      "access.snapshot() must not tear mid-render when DefaultPoliciesPanel reads policiesPending",
    );
    assert.equal(access.snapshot().state, "active");

    await view.flush();
    assert.equal(access.snapshot().state, "login");
    assert.equal(access.session.identity(), undefined);
    assert.equal(access.session.isCurrent(ticket), false);
  } finally {
    Date.now = realDateNow;
    unsubSession();
    unsubAccess();
    view?.unmount();
    access?.dispose();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("RestoreDialog, CompanyDialog, CandidateDialog, AccountDialog and PositionWorkspaceDialogs focus screen h1 when opener is removed or disabled", async () => {
  const samplePosition = {
    id: "pos-focus",
    company_id: "comp-1",
    title: "Kỹ sư Backend",
    revision: 1,
    archived_at: null,
  };
  const cases = [
    {
      name: "RestoreDialog",
      renderDialog: (onClose) =>
        h(
          RestoreDialog,
          { title: "Khôi phục", description: "Mô tả", onClose },
          h("button", { type: "button", onClick: onClose }, "Trong hộp thoại"),
        ),
    },
    {
      name: "CompanyDialog",
      renderDialog: (onClose) =>
        h(
          CompanyDialog,
          { title: "Sửa công ty", pending: false, onClose },
          h("button", { type: "button", onClick: onClose }, "Trong hộp thoại"),
        ),
    },
    {
      name: "CandidateDialog",
      renderDialog: (onClose) =>
        h(
          CandidateDialog,
          { title: "Sửa ứng viên", pending: false, onClose },
          h("button", { type: "button", onClick: onClose }, "Trong hộp thoại"),
        ),
    },
    {
      name: "AccountDialog",
      renderDialog: (onClose) =>
        h(
          AccountDialog,
          { title: "Thêm tài khoản", pending: false, onClose },
          h("button", { type: "button", onClick: onClose }, "Trong hộp thoại"),
        ),
    },
    {
      name: "RenamePositionDialog",
      renderDialog: (onClose) =>
        h(PositionWorkspaceDialogs, {
          position: samplePosition,
          canWrite: true,
          archived: false,
          busy: false,
          uncertain: false,
          loading: false,
          conflict: false,
          disabled: false,
          message: "",
          hasPendingCommand: false,
          restoreAsked: false,
          jdAsked: null,
          renameOpen: true,
          archiveDialogOpen: false,
          title: samplePosition.title,
          onTitleChange: () => {},
          onCloseRestore: () => {},
          onConfirmRestore: () => {},
          onCloseJdAsked: () => {},
          onConfirmJdAsked: () => {},
          onCloseRename: onClose,
          onSubmitRename: () => {},
          onCloseArchiveDialog: () => {},
          onConfirmArchive: () => {},
        }),
    },
    {
      name: "ArchivePositionDialog",
      renderDialog: (onClose) =>
        h(PositionWorkspaceDialogs, {
          position: samplePosition,
          canWrite: true,
          archived: false,
          busy: false,
          uncertain: false,
          loading: false,
          conflict: false,
          disabled: false,
          message: "",
          hasPendingCommand: false,
          restoreAsked: false,
          jdAsked: null,
          renameOpen: false,
          archiveDialogOpen: true,
          title: samplePosition.title,
          onTitleChange: () => {},
          onCloseRestore: () => {},
          onConfirmRestore: () => {},
          onCloseJdAsked: () => {},
          onConfirmJdAsked: () => {},
          onCloseRename: () => {},
          onSubmitRename: () => {},
          onCloseArchiveDialog: onClose,
          onConfirmArchive: () => {},
        }),
    },
  ];

  for (const dialogCase of cases) {
    function Host({ open, showOpener, disableOpener }) {
      return h(
        "main",
        null,
        h("h1", { tabIndex: -1 }, dialogCase.name),
        showOpener
          ? h("button", { type: "button", disabled: disableOpener }, "Mở")
          : null,
        open ? dialogCase.renderDialog(() => {}) : null,
      );
    }

    const view = mount(Host, {
      open: false,
      showOpener: true,
      disableOpener: false,
    });
    const prevQuery = globalThis.document.querySelector;
    globalThis.document.querySelector = (selector) => {
      if (selector === "main h1" || selector === "h1") {
        return view.find((n) => n.type === "h1");
      }
      return null;
    };
    const findOpener = () =>
      view.find((n) => n.type === "button" && n.text().trim() === "Mở");
    const findInnerButton = () => {
      const dlg = view.find((n) => n.props.role === "dialog");
      assert.ok(dlg, dialogCase.name);
      const buttons = view.findAll(
        (n) => n.type === "button" && n.text().trim() !== "Mở",
      );
      return buttons[0] ?? null;
    };

    try {
      // (a) Opener removed from DOM before close -> focus falls back to screen h1.
      const openerA = findOpener();
      assert.ok(openerA, dialogCase.name);
      openerA.focus();
      view.rerender({ open: true, showOpener: true, disableOpener: false });
      await view.flush();
      const innerA = findInnerButton();
      assert.ok(innerA, dialogCase.name);
      innerA.focus();
      view.rerender({ open: true, showOpener: false, disableOpener: false });
      await view.flush();
      assert.equal(openerA.isConnected, false, dialogCase.name);
      view.rerender({ open: false, showOpener: false, disableOpener: false });
      await view.flush();
      assert.equal(
        globalThis.document.activeElement,
        view.find((n) => n.type === "h1"),
        `${dialogCase.name}: removed opener`,
      );

      // (b) Opener disabled before close -> focus falls back to screen h1.
      view.rerender({ open: false, showOpener: true, disableOpener: false });
      await view.flush();
      const openerB = findOpener();
      assert.ok(openerB, dialogCase.name);
      openerB.focus();
      view.rerender({ open: true, showOpener: true, disableOpener: false });
      await view.flush();
      const innerB = findInnerButton();
      assert.ok(innerB, dialogCase.name);
      innerB.focus();
      view.rerender({ open: true, showOpener: true, disableOpener: true });
      await view.flush();
      view.rerender({ open: false, showOpener: true, disableOpener: true });
      await view.flush();
      assert.equal(
        globalThis.document.activeElement,
        view.find((n) => n.type === "h1"),
        `${dialogCase.name}: disabled opener`,
      );

      // (c) Opener connected and enabled -> focus returns to opener.
      view.rerender({ open: false, showOpener: true, disableOpener: false });
      await view.flush();
      const openerC = findOpener();
      assert.ok(openerC, dialogCase.name);
      openerC.focus();
      view.rerender({ open: true, showOpener: true, disableOpener: false });
      await view.flush();
      const innerC = findInnerButton();
      assert.ok(innerC, dialogCase.name);
      innerC.focus();
      view.rerender({ open: false, showOpener: true, disableOpener: false });
      await view.flush();
      assert.equal(
        globalThis.document.activeElement,
        openerC,
        `${dialogCase.name}: active opener`,
      );
    } finally {
      globalThis.document.querySelector = prevQuery;
      view.unmount();
    }
  }
});

test("2/cham-11: PdfPane waits for quoteMarks on same-page jumps, avoids stale marks/flashes, repeats same quote, and keeps scroll on clearQuote", async () => {
  const makeDeferred = () => {
    let resolve;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };
  const mockPdfUrl = pathToFileURL(
    path.join(import.meta.dirname, "__pdfjs-dist-mock__.cjs"),
  ).href;
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "pdfjs-dist") {
        return { url: mockPdfUrl, format: "commonjs", shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === mockPdfUrl) {
        return {
          format: "commonjs",
          shortCircuit: true,
          source:
            "module.exports = { get GlobalWorkerOptions() { return globalThis.__CV_TEST_PDFJS__.GlobalWorkerOptions; }, getDocument(...args) { return globalThis.__CV_TEST_PDFJS__.getDocument(...args); } };",
        };
      }
      return nextLoad(url, context);
    },
  });

  const prevDpr = globalThis.devicePixelRatio;
  globalThis.devicePixelRatio = 1;
  let renderCalls = 0;
  let onTextRequested = null;
  const waitTextRequest = () =>
    new Promise((resolve) => {
      onTextRequested = resolve;
    });
  const textItems = {
    items: [
      {
        str: "đoạn trên ở đầu trang",
        width: 200,
        transform: [12, 0, 0, 12, 48, 900],
      },
      {
        str: "đoạn dưới ở cuối trang",
        width: 200,
        transform: [12, 0, 0, 12, 48, 200],
      },
    ],
  };
  const fakeDocument = {
    numPages: 2,
    getPage: async () => ({
      getViewport: ({ scale }) => ({
        width: 600 * scale,
        height: 1000 * scale,
        transform: [scale, 0, 0, -scale, 0, 1000 * scale],
      }),
      render: () => {
        renderCalls += 1;
        return { promise: Promise.resolve(), cancel() {} };
      },
      getTextContent: () => {
        const deferred = makeDeferred();
        onTextRequested?.(deferred);
        onTextRequested = null;
        return deferred.promise;
      },
    }),
  };
  globalThis.__CV_TEST_PDFJS__ = {
    GlobalWorkerOptions: { workerSrc: "" },
    getDocument: () => ({
      promise: Promise.resolve(fakeDocument),
      destroy: async () => {},
    }),
  };

  const { PdfPane } = loadTsxModule("apps/desktop/src/documents/viewer.tsx");
  const session = makeSessionDouble("PdfPane", {
    GET: async () => ({
      response: {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/pdf" }),
      },
      data: new ArrayBuffer(8),
    }),
  });
  const baseProps = {
    session,
    target: { candidate_id: "cand-1", revision: 1 },
    record: {
      id: "doc-1",
      revision: 1,
      version_number: 1,
      file_name: "cv.pdf",
      page_count: 2,
      removed_at: null,
      invalidated_at: null,
      security_state: "not_required",
      integrity_verified_at: "2026-12-20T09:00:00Z",
    },
    setPage: () => {},
    clearQuote: () => {},
  };

  const scrollCalls = [];
  const view = mount(PdfPane, { ...baseProps, page: 1, quote: null });
  try {
    const box = view.find((n) =>
      String(n.props.className ?? "").includes("pdf-viewer-pages"),
    );
    const frame = view.find((n) => n.props.className === "pdf-page-frame");
    assert.ok(box && frame);
    box.clientWidth = 600;
    box.clientHeight = 400;
    frame.offsetTop = 0;
    frame.offsetLeft = 0;
    frame.clientHeight = 1000;
    frame.clientWidth = 600;
    box.querySelector = (selector) =>
      selector === ".pdf-page-frame" ? frame : null;
    box.scrollTo = (options) => {
      scrollCalls.push(options);
    };

    await view.waitFor(() => renderCalls === 1 && scrollCalls.length === 1);
    assert.deepEqual(scrollCalls[0], { top: 0, left: 0 });
    scrollCalls.length = 0;
    const marks = () =>
      view.findAll((n) => n.props.className === "pdf-quote-mark");

    // 1. Same-page jump to bottom quote: no false missing flash or early scroll before getTextContent resolves.
    const wait1 = waitTextRequest();
    view.rerender({
      ...baseProps,
      page: 1,
      quote: { text: "đoạn dưới ở cuối trang", seq: 1 },
    });
    const text1 = await wait1;
    await view.flush();
    assert.equal(
      view.text().includes("Không định vị được đoạn này trên trang"),
      false,
    );
    assert.equal(scrollCalls.length, 0);

    text1.resolve(textItems);
    await view.waitFor(() => marks().length > 0 && scrollCalls.length === 1);
    assert.ok(scrollCalls[0].top > 400);

    // 2. Switching to top quote on same page hides old marks while pending, then scrolls near top.
    scrollCalls.length = 0;
    const wait2 = waitTextRequest();
    view.rerender({
      ...baseProps,
      page: 1,
      quote: { text: "đoạn trên ở đầu trang", seq: 2 },
    });
    const text2 = await wait2;
    await view.flush();
    assert.equal(marks().length, 0);
    assert.equal(
      view.text().includes("Không định vị được đoạn này trên trang"),
      false,
    );
    assert.equal(scrollCalls.length, 0);

    text2.resolve(textItems);
    await view.waitFor(() => marks().length > 0 && scrollCalls.length === 1);
    assert.ok(scrollCalls[0].top < 100);

    // 3. Re-clicking the exact same quote (seq: 3) scrolls again immediately without repainting canvas.
    const rendersBeforeRepeat = renderCalls;
    scrollCalls.length = 0;
    view.rerender({
      ...baseProps,
      page: 1,
      quote: { text: "đoạn trên ở đầu trang", seq: 3 },
    });
    await view.flush();
    assert.equal(renderCalls, rendersBeforeRepeat);
    assert.equal(scrollCalls.length, 1);
    assert.ok(scrollCalls[0].top < 100);

    // 4. Clearing quote on the same page ("Bỏ chọn") does not yank scroll back to top.
    const rendersBeforeClear = renderCalls;
    scrollCalls.length = 0;
    view.rerender({ ...baseProps, page: 1, quote: null });
    await view.waitFor(() => renderCalls > rendersBeforeClear);
    await view.flush();
    assert.equal(scrollCalls.length, 0);

    // 5. Turning to page 2 resets scroll to the top of the new page.
    view.rerender({ ...baseProps, page: 2, quote: null });
    await view.waitFor(() => scrollCalls.length === 1);
    assert.deepEqual(scrollCalls[0], { top: 0, left: 0 });
  } finally {
    view.unmount();
    hook.deregister();
    delete globalThis.__CV_TEST_PDFJS__;
    if (prevDpr === undefined) delete globalThis.devicePixelRatio;
    else globalThis.devicePixelRatio = prevDpr;
  }
});
