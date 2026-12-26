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

const PEOPLE_TEST_CONFIG = {
  profile: "test",
  realm_key: "synthetic-audit-people",
  execution_mode: "standalone",
  api_origin: "http://127.0.0.1:1",
  request_timeout_ms: 1000,
  company_ui: { session_recheck_ms: 60_000 },
  document_upload: { progress_interval_ms: 1000 },
  screening: { board_poll_ms: 5000, ai_queue_order: "arrival" },
};

function loadPeopleModules() {
  globalThis.__CLIENT_CONFIGURATION__ ??= PEOPLE_TEST_CONFIG;
  const hadWin = "window" in globalThis;
  if (!hadWin) {
    globalThis.window = {
      addEventListener() {},
      removeEventListener() {},
      setTimeout,
      clearTimeout,
    };
  }
  try {
    return {
      CandidateWorkspace: loadTsxModule(
        "apps/desktop/src/candidates/workspace.tsx",
      ).CandidateWorkspace,
      CandidateRequestError: loadTsxModule(
        "apps/desktop/src/candidates/client.ts",
      ).CandidateRequestError,
      candidateCommands: loadTsxModule(
        "apps/desktop/src/candidates/commands.ts",
      ).candidateCommands,
      CompanyWorkspace: loadTsxModule(
        "apps/desktop/src/companies/workspace.tsx",
      ).CompanyWorkspace,
      CompanyListView: loadTsxModule("apps/desktop/src/companies/list-view.tsx")
        .CompanyListView,
      companyCommands: loadTsxModule("apps/desktop/src/companies/commands.ts")
        .companyCommands,
      clearScreenMemory: loadTsxModule("apps/desktop/src/screen-memory.ts")
        .clearScreenMemory,
    };
  } finally {
    if (!hadWin) delete globalThis.window;
  }
}

function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function findInNode(node, pred) {
  if (!node || typeof node !== "object") return null;
  if (pred(node)) return node;
  for (const child of node.children ?? []) {
    const hit = findInNode(child, pred);
    if (hit) return hit;
  }
  return null;
}

const AUDIT_COMPANY_CONSTRAINTS = {
  version: "v1",
  name_characters: 200,
  location_characters: 200,
  email_characters: 160,
  phone_characters: 40,
  page_size: 20,
  max_page_size: 50,
  search_characters: 120,
  duplicate_limit: 10,
};

function makeAuditCompany(overrides = {}) {
  return {
    id: "comp-1",
    name: "Công ty 1",
    office_location: "TP. Hồ Chí Minh",
    contact_email: "hr@comp1.example",
    contact_phone: "0281234567",
    recruiter_owner_id: null,
    revision: 1,
    archived_at: null,
    ...overrides,
  };
}

function makeAuditCandidateMetadata() {
  const kinds = ["source", "consent", "retention", "erasure", "resource"];
  return {
    next_after: null,
    limit: 25,
    actual_erasure: "later_owner_required",
    source_kinds: ["staff_entry", "candidate_provided", "referral"],
    constraints: {
      version: "v1",
      name_characters: 120,
      email_characters: 160,
      phone_characters: 40,
      source_characters: 500,
      reason_characters: 500,
      search_characters: 120,
      page_size: 20,
      max_page_size: 50,
      duplicate_limit: 10,
    },
    policies: kinds.map((kind) => ({
      id: `pol-${kind}`,
      kind,
      version: "v1",
      description: `Chính sách ${kind}`,
      owner_role: "agency-admin",
      expires_at: "2099-01-01T00:00:00+07:00",
      source_kinds: ["staff_entry", "candidate_provided", "referral"],
    })),
  };
}

function makeAuditCandidate(overrides = {}) {
  const DAY_MS = 24 * 60 * 60 * 1000;
  return {
    id: "cand-1",
    scope_id: "scope-1",
    privacy_epoch: "epoch-1",
    revision: 2,
    display_name: "Ứng viên 1",
    email: "uv1@example.com",
    phone: "0901234567",
    source_kind: "candidate_provided",
    source_description: "Ứng viên gửi qua email",
    consent_status: "active",
    consent_expires_at: new Date(Date.now() + 2 * DAY_MS).toISOString(),
    consent_max_seconds: 604800,
    archived_at: null,
    score: null,
    policy_pins: [
      {
        id: "pol-source",
        kind: "source",
        version: "v1",
        owner_role: "agency-admin",
        expires_at: "2099-01-01T00:00:00+07:00",
      },
    ],
    eligibility: {
      can_edit: true,
      can_renew: true,
      can_archive: true,
      can_restore: false,
      can_withdraw: true,
      can_request_erasure: true,
    },
    ...overrides,
  };
}

function makeAuditPosition(overrides = {}) {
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

function makeAuditCandidateEnv({
  name,
  permissions = ["candidate.read", "candidate.write", "staff.manage"],
  pages = null,
  records = new Map(),
  onGet = null,
  onList = null,
  onDuplicates = null,
  onEdit = null,
  onRenew = null,
  onAccess = null,
  onPdfs = null,
  onPositions = null,
}) {
  const metadata = makeAuditCandidateMetadata();
  let session;
  session = makeSessionDouble(name, {
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/access") {
        if (onAccess) return onAccess(session.identity());
        return {
          response: { ok: true, status: 200 },
          data: { identity: session.identity(), permissions },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs/limits") {
        return {
          response: { ok: true, status: 200 },
          data: { max_bytes: 10_000_000, queue_size: 10 },
        };
      }
      if (apiPath === "/staff/v1/candidates/{candidate_id}/pdfs") {
        if (onPdfs) return onPdfs(options);
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      if (
        apiPath ===
        "/staff/v1/candidates/{candidate_id}/pdfs/{document_id}/extraction"
      ) {
        return {
          response: { ok: true, status: 200 },
          data: { state: "complete" },
        };
      }
      if (apiPath === "/staff/v1/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [],
            next_after: null,
            limit: 25,
            constraints: {
              max_page_size: 100,
              page_size: 25,
              reason_characters: 500,
            },
          },
        };
      }
      if (apiPath === "/staff/v1/erasure/due") {
        return {
          response: { ok: true, status: 200 },
          data: { files_pending: 0, total: 0, items: [] },
        };
      }
      if (apiPath === "/staff/v1/positions") {
        if (onPositions) return onPositions(options);
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [],
            next_after: null,
            limit: 25,
            constraints: { search_characters: 120 },
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async () => ({ response: { ok: false, status: 404 }, error: {} }),
  });

  const client = {
    metadata: async () => metadata,
    list: async (_text, _archived, after, _signal, limit) => {
      if (onList) return onList(after, limit);
      if (pages) {
        const entry = pages.get(after ?? null) ?? {
          items: [],
          next_after: null,
        };
        return { ...entry, limit: 20, constraints: metadata.constraints };
      }
      return {
        items: [...records.values()],
        next_after: null,
        limit: 20,
        constraints: metadata.constraints,
      };
    },
    get: async (id) => {
      if (onGet) return onGet(id);
      const found = records.get(id);
      if (!found) throw new Error(`Missing candidate ${id}`);
      return found;
    },
    history: async () => ({ items: [], next_after_revision: null, limit: 25 }),
    duplicates: async (id) => {
      if (onDuplicates) return onDuplicates(id);
      return { items: [], limit: 10, automatic_merge: false };
    },
    create: async () => {
      throw new Error("unexpected create");
    },
    edit: async (id, body, key) => {
      if (onEdit) return onEdit(id, body, key);
      throw new Error("unexpected edit");
    },
    archive: async () => {
      throw new Error("unexpected archive");
    },
    restore: async () => {
      throw new Error("unexpected restore");
    },
    withdraw: async () => {
      throw new Error("unexpected withdraw");
    },
    renew: async (id, body, key) => {
      if (onRenew) return onRenew(id, body, key);
      throw new Error("unexpected renew");
    },
  };

  const access = {
    configuration: PEOPLE_TEST_CONFIG,
    recheck: async () => true,
  };
  return { session, client, access, metadata };
}

test("nguoi-2: CandidateWorkspace and CompanyWorkspace preserve page 1 selections while loading page 2, after page 2 loads, and back on page 1", async () => {
  const { CandidateWorkspace, CompanyWorkspace, clearScreenMemory } =
    loadPeopleModules();

  // Part A: CandidateWorkspace
  {
    const c1 = makeAuditCandidate({ id: "cand-1", display_name: "Ứng viên 1" });
    const c2 = makeAuditCandidate({ id: "cand-2", display_name: "Ứng viên 2" });
    const c3 = makeAuditCandidate({ id: "cand-3", display_name: "Ứng viên 3" });
    const c4 = makeAuditCandidate({ id: "cand-4", display_name: "Ứng viên 4" });
    let page2Gate = null;
    const env = makeAuditCandidateEnv({
      name: "nguoi2-cand",
      onList: async (after, limit) => {
        if (limit !== undefined) {
          return {
            items: [c1, c2, c3, c4],
            next_after: null,
            limit,
            constraints: env.metadata.constraints,
          };
        }
        if (after === "cur-2") {
          if (page2Gate) await page2Gate.promise;
          return {
            items: [c3, c4],
            next_after: null,
            limit: 20,
            constraints: env.metadata.constraints,
          };
        }
        return {
          items: [c1, c2],
          next_after: "cur-2",
          limit: 20,
          constraints: env.metadata.constraints,
        };
      },
    });

    clearScreenMemory();
    const view = mount(
      () =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: null,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked: false,
          }),
        ),
      {},
    );
    try {
      const box = (label) =>
        view.find(
          (n) => n.props.role === "checkbox" && n.props["aria-label"] === label,
        );
      await view.waitFor(() => box("Chọn Ứng viên 1") !== null);

      box("Chọn Ứng viên 1").props.onClick();
      await view.flush();
      box("Chọn Ứng viên 2").props.onClick();
      await view.flush();
      assert.ok(view.text().includes("Đã chọn 2"));

      // Navigate to page 2 while page 2 is still loading, then finish loading.
      page2Gate = makeDeferred();
      view
        .find((n) => n.type === "button" && n.text().trim() === "Trang tiếp")
        .props.onClick();
      await view.flush();
      assert.ok(view.text().includes("Đã chọn 2"));

      page2Gate.resolve();
      page2Gate = null;
      await view.waitFor(() => view.text().includes("Ứng viên 3"));
      assert.ok(view.text().includes("Đã chọn 2"));

      // Return to page 1: both candidates remain selected.
      view
        .find((n) => n.type === "button" && n.text().trim() === "Trang trước")
        .props.onClick();
      await view.flush();
      await view.waitFor(() => box("Chọn Ứng viên 1") !== null);
      assert.ok(view.text().includes("Đã chọn 2"));
      assert.equal(box("Chọn Ứng viên 1")?.props["aria-checked"], true);
      assert.equal(box("Chọn Ứng viên 2")?.props["aria-checked"], true);

      // Select all 4 across both pages, page forward and back -> all 4 remain selected.
      await view.waitFor(() => view.text().includes("Chọn tất cả 4 kết quả"));
      view
        .find(
          (n) =>
            n.type === "button" && n.text().trim() === "Chọn tất cả 4 kết quả",
        )
        .props.onClick();
      await view.flush();
      assert.ok(view.text().includes("Đã chọn 4"));

      view
        .find((n) => n.type === "button" && n.text().trim() === "Trang tiếp")
        .props.onClick();
      await view.flush();
      await view.waitFor(() => view.text().includes("Ứng viên 3"));
      assert.ok(view.text().includes("Đã chọn 4"));

      view
        .find((n) => n.type === "button" && n.text().trim() === "Trang trước")
        .props.onClick();
      await view.flush();
      await view.waitFor(() => view.text().includes("Ứng viên 1"));
      assert.ok(view.text().includes("Đã chọn 4"));
    } finally {
      page2Gate?.resolve();
      view.unmount();
      clearScreenMemory();
    }
  }

  // Part B: CompanyWorkspace
  {
    const comp1 = makeAuditCompany({ id: "comp-1", name: "Công ty 1" });
    const comp2 = makeAuditCompany({ id: "comp-2", name: "Công ty 2" });
    const comp3 = makeAuditCompany({ id: "comp-3", name: "Công ty 3" });
    const comp4 = makeAuditCompany({ id: "comp-4", name: "Công ty 4" });
    let page2Gate = null;
    let session;
    session = makeSessionDouble("nguoi2-comp", {
      GET: async (apiPath, options) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: ["company.read", "company.write", "staff.manage"],
            },
          };
        }
        if (apiPath === "/staff/v1/company-owners") {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after: null },
          };
        }
        if (apiPath === "/staff/v1/companies") {
          const after = options?.params?.query?.after ?? null;
          if (after === "cur-2") {
            if (page2Gate) await page2Gate.promise;
            return {
              response: { ok: true, status: 200 },
              data: {
                items: [comp3, comp4],
                next_after: null,
                constraints: AUDIT_COMPANY_CONSTRAINTS,
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [comp1, comp2],
              next_after: "cur-2",
              constraints: AUDIT_COMPANY_CONSTRAINTS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async () => ({ response: { ok: false, status: 404 }, error: {} }),
    });

    clearScreenMemory();
    const view = mount(
      () =>
        h(CompanyWorkspace, {
          session,
          access: { recheck: async () => true },
          selectedId: null,
          onSelect: () => {},
          blocked: false,
          presentation: "companies",
          onOpenPosition: () => {},
        }),
      {},
    );
    try {
      const box = (label) =>
        view.find(
          (n) => n.props.role === "checkbox" && n.props["aria-label"] === label,
        );
      await view.waitFor(() => box("Chọn Công ty 1") !== null);

      box("Chọn Công ty 1").props.onClick();
      await view.flush();
      box("Chọn Công ty 2").props.onClick();
      await view.flush();
      assert.ok(view.text().includes("Đã chọn 2"));

      page2Gate = makeDeferred();
      view
        .find((n) => n.type === "button" && n.text().trim() === "Trang tiếp")
        .props.onClick();
      await view.flush();
      assert.ok(view.text().includes("Đã chọn 2"));

      page2Gate.resolve();
      page2Gate = null;
      await view.waitFor(() => view.text().includes("Công ty 3"));
      assert.ok(view.text().includes("Đã chọn 2"));

      view
        .find((n) => n.type === "button" && n.text().trim() === "Trang trước")
        .props.onClick();
      await view.flush();
      await view.waitFor(() => box("Chọn Công ty 1") !== null);
      assert.ok(view.text().includes("Đã chọn 2"));
      assert.equal(box("Chọn Công ty 1")?.props["aria-checked"], true);
      assert.equal(box("Chọn Công ty 2")?.props["aria-checked"], true);
    } finally {
      page2Gate?.resolve();
      view.unmount();
      clearScreenMemory();
    }
  }
});

test("nguoi-3: CompanyWorkspace settles in-flight create results (201, 422, 503) after blocked recovery without silently resending stale body", async () => {
  const { CompanyWorkspace, companyCommands, clearScreenMemory } =
    loadPeopleModules();

  function setupScenario(name, postHandler) {
    const posts = [];
    let session;
    session = makeSessionDouble(name, {
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: ["company.read", "company.write"],
            },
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
            data: {
              items: [],
              next_after: null,
              constraints: AUDIT_COMPANY_CONSTRAINTS,
            },
          };
        }
        if (apiPath === "/staff/v1/companies/{company_id}") {
          return {
            response: { ok: true, status: 200 },
            data: makeAuditCompany({ id: "comp-new", name: "Công ty Alpha" }),
          };
        }
        if (apiPath === "/staff/v1/companies/{company_id}/positions") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [],
              next_after: null,
              limit: 20,
              constraints: {
                version: "v1",
                title_characters: 200,
                jd_content_characters: 20000,
                jd_source_characters: 500,
                page_size: 20,
                max_page_size: 50,
                search_characters: 120,
              },
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath === "/staff/v1/companies") {
          const entry = {
            body: structuredClone(options?.body),
            key: options?.params?.header?.["Idempotency-Key"],
          };
          posts.push(entry);
          return postHandler(posts.length, entry);
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    function Host({ blocked }) {
      const [selectedId, setSelectedId] = HarnessReact.useState(null);
      return h(CompanyWorkspace, {
        session,
        access: { recheck: async () => true },
        selectedId,
        onSelect: setSelectedId,
        blocked,
        presentation: "companies",
        onOpenPosition: () => {},
      });
    }
    return { session, posts, Host };
  }

  // (a) 201 settles while blocked=true -> recovers by closing dialog with success banner and 1 POST total.
  {
    const gate = makeDeferred();
    const { session, posts, Host } = setupScenario("nguoi3-201", async () => {
      await gate.promise;
      return {
        response: { ok: true, status: 201 },
        data: {
          company: makeAuditCompany({ id: "comp-new", name: "Công ty Alpha" }),
          duplicate_suggestions: [],
          replayed: false,
        },
      };
    });
    clearScreenMemory();
    const view = mount(Host, { blocked: false });
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Thêm công ty") &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text().includes("Thêm công ty"))
        .props.onClick();
      await view.flush();

      view
        .find(
          (n) => n.type === "input" && n.props["aria-label"] === "Tên công ty",
        )
        .props.onChange({ target: { value: "Công ty Alpha" } });
      await view.flush();
      view
        .find(
          (n) =>
            n.type === "form" && n.props["aria-label"] === "Thông tin công ty",
        )
        .props.onSubmit({ preventDefault() {} });
      await view.flush();
      assert.equal(posts.length, 1);

      view.rerender({ blocked: true });
      await view.flush();
      gate.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      view.rerender({ blocked: false });
      await view.flush();
      await view.waitFor(
        () =>
          view.find((n) => n.props.role === "dialog") === null &&
          view.text().includes("Đã tạo công ty."),
      );
      assert.equal(posts.length, 1);
    } finally {
      gate.resolve();
      companyCommands(session).clear();
      view.unmount();
      clearScreenMemory();
    }
  }

  // (b) 422 settles while blocked=true -> error appears without extra POST; editing email sends fresh body + key.
  {
    const gate = makeDeferred();
    const { session, posts, Host } = setupScenario(
      "nguoi3-422",
      async (attempt, entry) => {
        if (attempt === 1) {
          await gate.promise;
          return {
            response: { ok: false, status: 422 },
            error: {
              code: "COMPANY_INPUT_INVALID",
              message: "Email không hợp lệ.",
              field: "contact_email",
              action: null,
            },
          };
        }
        return {
          response: { ok: true, status: 201 },
          data: {
            company: makeAuditCompany({
              id: "comp-new",
              name: entry.body.name,
              contact_email: entry.body.contact_email,
            }),
            duplicate_suggestions: [],
            replayed: false,
          },
        };
      },
    );
    clearScreenMemory();
    const view = mount(Host, { blocked: false });
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Thêm công ty") &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text().includes("Thêm công ty"))
        .props.onClick();
      await view.flush();

      view
        .find(
          (n) => n.type === "input" && n.props["aria-label"] === "Tên công ty",
        )
        .props.onChange({ target: { value: "Công ty Alpha" } });
      await view.flush();
      view
        .find(
          (n) =>
            n.type === "input" && n.props["aria-label"] === "Email liên hệ",
        )
        .props.onChange({ target: { value: "khong-hop-le" } });
      await view.flush();
      view
        .find(
          (n) =>
            n.type === "form" && n.props["aria-label"] === "Thông tin công ty",
        )
        .props.onSubmit({ preventDefault() {} });
      await view.flush();
      assert.equal(posts.length, 1);

      view.rerender({ blocked: true });
      await view.flush();
      gate.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      view.rerender({ blocked: false });
      await view.flush();
      await view.waitFor(() => view.text().includes("Email không hợp lệ."));
      assert.equal(posts.length, 1);

      // Edit email and resubmit -> fresh body and rotated Idempotency-Key.
      view
        .find(
          (n) =>
            n.type === "input" && n.props["aria-label"] === "Email liên hệ",
        )
        .props.onChange({ target: { value: "ok@alpha.vn" } });
      await view.flush();
      view
        .find(
          (n) =>
            n.type === "form" && n.props["aria-label"] === "Thông tin công ty",
        )
        .props.onSubmit({ preventDefault() {} });
      await view.flush();
      await view.waitFor(() => view.text().includes("Đã tạo công ty."));
      assert.equal(posts.length, 2);
      assert.equal(posts[1].body.contact_email, "ok@alpha.vn");
      assert.notEqual(posts[1].key, posts[0].key);
    } finally {
      gate.resolve();
      companyCommands(session).clear();
      view.unmount();
      clearScreenMemory();
    }
  }

  // (c) 503 settles while blocked=true -> transitions to uncertain without auto-loop; clicking Retry reuses key & body.
  {
    const gate = makeDeferred();
    const { session, posts, Host } = setupScenario(
      "nguoi3-503",
      async (attempt, entry) => {
        if (attempt === 1) {
          await gate.promise;
          return {
            response: { ok: false, status: 503 },
            error: {
              code: "DATABASE_UNAVAILABLE",
              message: "Tạm thời chưa lưu được.",
              field: null,
              action: "retry_same_key",
            },
          };
        }
        return {
          response: { ok: true, status: 201 },
          data: {
            company: makeAuditCompany({
              id: "comp-new",
              name: entry.body.name,
            }),
            duplicate_suggestions: [],
            replayed: false,
          },
        };
      },
    );
    clearScreenMemory();
    const view = mount(Host, { blocked: false });
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Thêm công ty") &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text().includes("Thêm công ty"))
        .props.onClick();
      await view.flush();

      view
        .find(
          (n) => n.type === "input" && n.props["aria-label"] === "Tên công ty",
        )
        .props.onChange({ target: { value: "Công ty Gamma" } });
      await view.flush();
      view
        .find(
          (n) =>
            n.type === "form" && n.props["aria-label"] === "Thông tin công ty",
        )
        .props.onSubmit({ preventDefault() {} });
      await view.flush();
      assert.equal(posts.length, 1);

      view.rerender({ blocked: true });
      await view.flush();
      gate.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      view.rerender({ blocked: false });
      await view.flush();
      await view.waitFor(() => {
        const retryBtn = view.find(
          (n) => n.type === "button" && n.text().trim() === "Thử lại thao tác",
        );
        return retryBtn !== null && !retryBtn.props.disabled;
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(posts.length, 1);

      view
        .find(
          (n) =>
            n.type === "form" && n.props["aria-label"] === "Thông tin công ty",
        )
        .props.onSubmit({ preventDefault() {} });
      await view.flush();
      await view.waitFor(() => view.text().includes("Đã tạo công ty."));
      assert.equal(posts.length, 2);
      assert.equal(posts[1].key, posts[0].key);
      assert.deepEqual(posts[1].body, posts[0].body);
    } finally {
      gate.resolve();
      companyCommands(session).clear();
      view.unmount();
      clearScreenMemory();
    }
  }
});

test("nguoi-4: CandidateWorkspace clears conflict/formFailure on Reload or Close and shows Tải lại on out-of-dialog 409 banner", async () => {
  const {
    CandidateWorkspace,
    CandidateRequestError,
    candidateCommands,
    clearScreenMemory,
  } = loadPeopleModules();

  const conflictMsg = "Người khác vừa sửa mục này. Bấm Tải lại để xem bản mới.";
  const conflictError = () =>
    new CandidateRequestError(409, {
      code: "CANDIDATE_REVISION_CONFLICT",
      message: conflictMsg,
      field: null,
      action: "reload_current_revision",
      errors: [],
    });

  // 1. 409 inside RenewalForm -> clicking Tải lại closes dialog, reloads rev 3, and leaves no stuck conflict/alert banner.
  {
    const records = new Map([
      ["cand-409", makeAuditCandidate({ id: "cand-409", revision: 2 })],
    ]);
    let getCount = 0;
    const env = makeAuditCandidateEnv({
      name: "nguoi4-409",
      records,
      onGet: async (id) => {
        getCount += 1;
        return records.get(id);
      },
      onRenew: async () => {
        records.set(
          "cand-409",
          makeAuditCandidate({ id: "cand-409", revision: 3 }),
        );
        throw conflictError();
      },
    });

    clearScreenMemory();
    const view = mount(
      () =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: "cand-409",
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked: false,
          }),
        ),
      {},
    );
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Gia hạn đồng ý" &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find(
          (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
        )
        .props.onClick();
      await view.flush();

      const dialog = () => view.find((n) => n.props.role === "dialog");
      findInNode(
        dialog(),
        (n) =>
          n.type === "textarea" &&
          n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
      ).props.onChange({ target: { value: "Trả lời email" } });
      await view.flush();
      findInNode(
        dialog(),
        (n) => n.props?.["data-field"] === "consent_confirmed",
      ).props.onClick();
      await view.flush();
      findInNode(
        dialog(),
        (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
      ).props.onSubmit({ preventDefault() {} });
      await view.flush();

      await view.waitFor(() =>
        (dialog()?.text() ?? "").includes("Hồ sơ đã thay đổi"),
      );
      const getsBefore = getCount;
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Tải lại",
      ).props.onClick();
      await view.flush();
      await view.waitFor(() => dialog() === null && getCount > getsBefore);
      assert.equal(view.text().includes(conflictMsg), false);
      assert.equal(
        view.find((n) => n.props.role === "alert"),
        null,
      );
    } finally {
      candidateCommands.purge(env.session);
      view.unmount();
      clearScreenMemory();
    }
  }

  // 2. Validation error inside Create dialog -> clicking Đóng leaves no stuck alert banner on list.
  {
    const env = makeAuditCandidateEnv({
      name: "nguoi4-close",
      records: new Map([["cand-1", makeAuditCandidate()]]),
    });
    clearScreenMemory();
    const view = mount(
      () =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: null,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked: false,
          }),
        ),
      {},
    );
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Thêm ứng viên không có CV") &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find(
          (n) =>
            n.type === "button" &&
            n.text().includes("Thêm ứng viên không có CV"),
        )
        .props.onClick();
      await view.flush();

      const dialog = () => view.find((n) => n.props.role === "dialog");
      findInNode(dialog(), (n) => n.type === "form").props.onSubmit({
        preventDefault() {},
      });
      await view.flush();
      assert.ok(findInNode(dialog(), (n) => n.props.role === "alert"));

      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Đóng",
      ).props.onClick();
      await view.flush();
      assert.equal(dialog(), null);
      assert.equal(
        view.find((n) => n.props.role === "alert"),
        null,
      );
    } finally {
      candidateCommands.purge(env.session);
      view.unmount();
      clearScreenMemory();
    }
  }

  // 3. 503 -> Đóng (keeps pending banner) -> Kiểm tra lại gets 409 -> banner offers Tải lại which reloads and clears banner.
  {
    const records = new Map([
      ["cand-503-409", makeAuditCandidate({ id: "cand-503-409", revision: 2 })],
    ]);
    let renewAttempts = 0;
    let getCount = 0;
    const env = makeAuditCandidateEnv({
      name: "nguoi4-503-409",
      records,
      onGet: async (id) => {
        getCount += 1;
        return records.get(id);
      },
      onRenew: async () => {
        renewAttempts += 1;
        if (renewAttempts === 1) {
          throw new CandidateRequestError(503, {
            code: "DATABASE_UNAVAILABLE",
            message: "Chưa biết đã lưu được chưa.",
            field: null,
            action: "retry_same_command",
            errors: [],
          });
        }
        records.set(
          "cand-503-409",
          makeAuditCandidate({ id: "cand-503-409", revision: 3 }),
        );
        throw conflictError();
      },
    });
    clearScreenMemory();
    const view = mount(
      () =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: "cand-503-409",
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked: false,
          }),
        ),
      {},
    );
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Gia hạn đồng ý" &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find(
          (n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý",
        )
        .props.onClick();
      await view.flush();

      const dialog = () => view.find((n) => n.props.role === "dialog");
      findInNode(
        dialog(),
        (n) =>
          n.type === "textarea" &&
          n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
      ).props.onChange({ target: { value: "Trả lời email" } });
      await view.flush();
      findInNode(
        dialog(),
        (n) => n.props?.["data-field"] === "consent_confirmed",
      ).props.onClick();
      await view.flush();
      findInNode(
        dialog(),
        (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
      ).props.onSubmit({ preventDefault() {} });
      await view.flush();

      await view.waitFor(() =>
        view.text().includes("Chưa biết đã lưu được chưa"),
      );
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Đóng",
      ).props.onClick();
      await view.flush();
      assert.equal(dialog(), null);
      assert.ok(view.text().includes("Chưa biết đã lưu được chưa"));

      view
        .find((n) => n.type === "button" && n.text().trim() === "Kiểm tra lại")
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          !view.text().includes("Chưa biết đã lưu được chưa") &&
          view.text().includes(conflictMsg),
      );

      const reloadBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Tải lại",
      );
      assert.ok(reloadBtn, "Out-of-dialog 409 banner must render Tải lại");
      const getsBefore = getCount;
      reloadBtn.props.onClick();
      await view.flush();
      await view.waitFor(
        () => getCount > getsBefore && !view.text().includes(conflictMsg),
      );
      assert.equal(
        view.find((n) => n.props.role === "alert"),
        null,
      );
    } finally {
      candidateCommands.purge(env.session);
      view.unmount();
      clearScreenMemory();
    }
  }
});

test("nguoi-5 (list-view): CompanyListView marks each company link with data-company-id", async () => {
  const { CompanyListView } = loadPeopleModules();
  const view = mount(CompanyListView, {
    search: "",
    onSearchChange: () => {},
    query: { q: "", archived: false, after: null, before: [], serial: 0 },
    onSearchSubmit: () => {},
    onToggleArchived: () => {},
    onQueryChange: () => {},
    loading: false,
    page: {
      items: [
        makeAuditCompany({ id: "comp-1", name: "Công ty 1" }),
        makeAuditCompany({ id: "comp-2", name: "Công ty 2" }),
      ],
      next_after: null,
      constraints: AUDIT_COMPANY_CONSTRAINTS,
    },
    owners: [],
    canWrite: true,
    onSelect: () => {},
  });
  try {
    const link1 = view.find(
      (n) => n.type === "a" && n.props["data-company-id"] === "comp-1",
    );
    const link2 = view.find(
      (n) => n.type === "a" && n.props["data-company-id"] === "comp-2",
    );
    assert.ok(link1);
    assert.ok(link2);
    assert.equal(link1.text().trim(), "Công ty 1");
    assert.equal(link2.text().trim(), "Công ty 2");
  } finally {
    view.unmount();
  }
});

test("nguoi-6: CandidateWorkspace and CompanyWorkspace keep focus on paging buttons and preserve status region while loading", async () => {
  const { CandidateWorkspace, CompanyWorkspace, clearScreenMemory } =
    loadPeopleModules();

  // Part A: CandidateWorkspace (3 pages)
  {
    const c1 = makeAuditCandidate({ id: "c-1", display_name: "Ứng viên P1" });
    const c2 = makeAuditCandidate({ id: "c-2", display_name: "Ứng viên P2" });
    const c3 = makeAuditCandidate({ id: "c-3", display_name: "Ứng viên P3" });
    let pendingGate = null;
    const listCursors = [];
    const env = makeAuditCandidateEnv({
      name: "nguoi6-cand",
      onList: async (after) => {
        listCursors.push(after ?? null);
        if (pendingGate) {
          const gate = pendingGate;
          pendingGate = null;
          await gate.promise;
        }
        if (after === "cur-2") {
          return {
            items: [c2],
            next_after: "cur-3",
            limit: 20,
            constraints: env.metadata.constraints,
          };
        }
        if (after === "cur-3") {
          return {
            items: [c3],
            next_after: null,
            limit: 20,
            constraints: env.metadata.constraints,
          };
        }
        return {
          items: [c1],
          next_after: "cur-2",
          limit: 20,
          constraints: env.metadata.constraints,
        };
      },
    });

    clearScreenMemory();
    const view = mount(
      () =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: null,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked: false,
          }),
        ),
      {},
    );
    const gates = [];
    try {
      const findBtn = (label) =>
        view.find((n) => n.type === "button" && n.text().trim() === label);
      const findStatus = () =>
        view.find(
          (n) =>
            n.type === "p" &&
            n.props.role === "status" &&
            !String(n.props.className ?? "").includes("sr-only"),
        );

      await view.waitFor(
        () =>
          view.text().includes("Ứng viên P1") &&
          findBtn("Trang tiếp")?.props.disabled === false,
      );
      const nextButton = findBtn("Trang tiếp");
      const statusNode = findStatus();
      assert.ok(nextButton && statusNode);
      nextButton.focus();
      assert.equal(globalThis.document.activeElement, nextButton);

      // Page 1 -> Page 2 while loading: same DOM node, aria-disabled=true, focus preserved, double-click ignored.
      const gate2 = makeDeferred();
      gates.push(gate2);
      pendingGate = gate2;
      const callsBefore2 = listCursors.length;
      nextButton.props.onClick();
      await view.flush();
      assert.equal(listCursors.length, callsBefore2 + 1);
      assert.equal(nextButton.isConnected, true);
      assert.equal(findBtn("Trang tiếp"), nextButton);
      assert.equal(nextButton.props.disabled, false);
      assert.equal(nextButton.props["aria-disabled"], true);
      assert.equal(globalThis.document.activeElement, nextButton);
      assert.equal(statusNode.isConnected, true);
      assert.equal(statusNode.text().trim(), "Đang tải hồ sơ ứng viên…");

      nextButton.props.onClick();
      await view.flush();
      assert.equal(listCursors.length, callsBefore2 + 1);

      gate2.resolve();
      await view.waitFor(
        () =>
          view.text().includes("Ứng viên P2") &&
          nextButton.props["aria-disabled"] === undefined,
      );
      assert.equal(findBtn("Trang tiếp"), nextButton);
      assert.equal(globalThis.document.activeElement, nextButton);

      // Page 2 -> Page 3
      nextButton.props.onClick();
      await view.flush();
      await view.waitFor(() => view.text().includes("Ứng viên P3"));

      // Page 3 -> Page 2 while loading
      const prevButton = findBtn("Trang trước");
      assert.ok(prevButton);
      prevButton.focus();
      const gateBack2 = makeDeferred();
      gates.push(gateBack2);
      pendingGate = gateBack2;
      prevButton.props.onClick();
      await view.flush();
      assert.equal(prevButton.isConnected, true);
      assert.equal(prevButton.props.disabled, false);
      assert.equal(prevButton.props["aria-disabled"], true);
      assert.equal(globalThis.document.activeElement, prevButton);

      gateBack2.resolve();
      await view.waitFor(
        () =>
          view.text().includes("Ứng viên P2") &&
          prevButton.props["aria-disabled"] === undefined,
      );
      assert.equal(globalThis.document.activeElement, prevButton);

      // Page 2 -> Page 1 while loading (query.before becomes [] immediately; button stays enabled + aria-disabled until loaded).
      const gateBack1 = makeDeferred();
      gates.push(gateBack1);
      pendingGate = gateBack1;
      prevButton.props.onClick();
      await view.flush();
      assert.equal(prevButton.isConnected, true);
      assert.equal(prevButton.props.disabled, false);
      assert.equal(prevButton.props["aria-disabled"], true);
      assert.equal(globalThis.document.activeElement, prevButton);

      gateBack1.resolve();
      await view.waitFor(() => view.text().includes("Ứng viên P1"));
      assert.equal(prevButton.props.disabled, true);
    } finally {
      gates.forEach((g) => g.resolve());
      view.unmount();
      clearScreenMemory();
    }
  }

  // Part B: CompanyWorkspace (3 pages)
  {
    const comp1 = makeAuditCompany({ id: "co-1", name: "Công ty P1" });
    const comp2 = makeAuditCompany({ id: "co-2", name: "Công ty P2" });
    const comp3 = makeAuditCompany({ id: "co-3", name: "Công ty P3" });
    let pendingGate = null;
    const listCursors = [];
    let session;
    session = makeSessionDouble("nguoi6-comp", {
      GET: async (apiPath, options) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: ["company.read", "company.write"],
            },
          };
        }
        if (apiPath === "/staff/v1/company-owners") {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after: null },
          };
        }
        if (apiPath === "/staff/v1/companies") {
          const after = options?.params?.query?.after ?? null;
          listCursors.push(after);
          if (pendingGate) {
            const gate = pendingGate;
            pendingGate = null;
            await gate.promise;
          }
          const data =
            after === "cur-2"
              ? {
                  items: [comp2],
                  next_after: "cur-3",
                  constraints: AUDIT_COMPANY_CONSTRAINTS,
                }
              : after === "cur-3"
                ? {
                    items: [comp3],
                    next_after: null,
                    constraints: AUDIT_COMPANY_CONSTRAINTS,
                  }
                : {
                    items: [comp1],
                    next_after: "cur-2",
                    constraints: AUDIT_COMPANY_CONSTRAINTS,
                  };
          return { response: { ok: true, status: 200 }, data };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async () => ({ response: { ok: false, status: 404 }, error: {} }),
    });

    clearScreenMemory();
    const view = mount(
      () =>
        h(CompanyWorkspace, {
          session,
          access: { recheck: async () => true },
          selectedId: null,
          onSelect: () => {},
          blocked: false,
          presentation: "companies",
          onOpenPosition: () => {},
        }),
      {},
    );
    const gates = [];
    try {
      const findBtn = (label) =>
        view.find((n) => n.type === "button" && n.text().trim() === label);
      const findStatus = () =>
        view.find(
          (n) =>
            n.type === "p" &&
            n.props.role === "status" &&
            !String(n.props.className ?? "").includes("sr-only"),
        );

      await view.waitFor(
        () =>
          view.text().includes("Công ty P1") &&
          findBtn("Trang tiếp")?.props.disabled === false,
      );
      const nextButton = findBtn("Trang tiếp");
      const statusNode = findStatus();
      assert.ok(nextButton && statusNode);
      nextButton.focus();

      const gate2 = makeDeferred();
      gates.push(gate2);
      pendingGate = gate2;
      const callsBefore2 = listCursors.length;
      nextButton.props.onClick();
      await view.flush();
      assert.equal(listCursors.length, callsBefore2 + 1);
      assert.equal(nextButton.isConnected, true);
      assert.equal(findBtn("Trang tiếp"), nextButton);
      assert.equal(nextButton.props.disabled, false);
      assert.equal(nextButton.props["aria-disabled"], true);
      assert.equal(globalThis.document.activeElement, nextButton);
      assert.equal(statusNode.isConnected, true);
      assert.equal(statusNode.text().trim(), "Đang tải công ty…");

      nextButton.props.onClick();
      await view.flush();
      assert.equal(listCursors.length, callsBefore2 + 1);

      gate2.resolve();
      await view.waitFor(
        () =>
          view.text().includes("Công ty P2") &&
          nextButton.props["aria-disabled"] === undefined,
      );
      assert.equal(globalThis.document.activeElement, nextButton);

      // Page 2 -> Page 3 -> Page 2 -> Page 1
      nextButton.props.onClick();
      await view.flush();
      await view.waitFor(() => view.text().includes("Công ty P3"));

      const prevButton = findBtn("Trang trước");
      assert.ok(prevButton);
      prevButton.focus();
      const gateBack2 = makeDeferred();
      gates.push(gateBack2);
      pendingGate = gateBack2;
      prevButton.props.onClick();
      await view.flush();
      assert.equal(prevButton.isConnected, true);
      assert.equal(prevButton.props.disabled, false);
      assert.equal(prevButton.props["aria-disabled"], true);
      assert.equal(globalThis.document.activeElement, prevButton);

      gateBack2.resolve();
      await view.waitFor(
        () =>
          view.text().includes("Công ty P2") &&
          prevButton.props["aria-disabled"] === undefined,
      );
      assert.equal(globalThis.document.activeElement, prevButton);

      const gateBack1 = makeDeferred();
      gates.push(gateBack1);
      pendingGate = gateBack1;
      prevButton.props.onClick();
      await view.flush();
      assert.equal(prevButton.isConnected, true);
      assert.equal(prevButton.props.disabled, false);
      assert.equal(prevButton.props["aria-disabled"], true);
      assert.equal(globalThis.document.activeElement, prevButton);

      gateBack1.resolve();
      await view.waitFor(() => view.text().includes("Công ty P1"));
      assert.equal(prevButton.props.disabled, true);
    } finally {
      gates.forEach((g) => g.resolve());
      view.unmount();
      clearScreenMemory();
    }
  }
});

test("cham-3: CandidateWorkspace hides Sửa hồ sơ while PDF list is loading or failed, avoids false empty/has-CV text, and recovers via Retry", async () => {
  const { CandidateWorkspace, clearScreenMemory } = loadPeopleModules();

  const cand = makeAuditCandidate({
    id: "cand-cham-3",
    eligibility: {
      can_edit: true,
      can_renew: true,
      can_archive: true,
      can_restore: false,
      can_withdraw: true,
      can_request_erasure: true,
    },
  });

  // Scenario A: pending -> 503 STORAGE_BUSY -> Retry (empty) enables Sửa hồ sơ.
  {
    const firstPdfGate = makeDeferred();
    let pdfCall = 0;
    const env = makeAuditCandidateEnv({
      name: "cham3-empty",
      records: new Map([[cand.id, cand]]),
      onPdfs: async () => {
        pdfCall += 1;
        if (pdfCall === 1) {
          await firstPdfGate.promise;
          return {
            response: { ok: false, status: 503 },
            error: {
              code: "STORAGE_BUSY",
              message: "Kho tài liệu đang bận.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      },
    });
    clearScreenMemory();
    const view = mount(
      () =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: cand.id,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked: false,
          }),
        ),
      {},
    );
    try {
      // 1. While GET .../pdfs is pending: Sửa hồ sơ is absent and no false "đã có CV" message.
      await view.waitFor(() =>
        view.text().includes("Đang kiểm tra danh sách CV"),
      );
      assert.equal(
        view.find((n) => n.type === "button" && n.text().includes("Sửa hồ sơ")),
        null,
      );
      assert.equal(
        view
          .text()
          .includes(
            "Hồ sơ đã có CV nên không sửa được. Nếu sai, gỡ khỏi danh sách rồi nạp lại CV; điểm đã chấm không chuyển theo.",
          ),
        false,
      );

      // 2. GET .../pdfs fails with 503 STORAGE_BUSY: still no Sửa hồ sơ, no false empty/has-CV text, Retry button available.
      firstPdfGate.resolve();
      await view.waitFor(() =>
        view.text().includes("Chưa kiểm tra được danh sách CV"),
      );
      assert.equal(
        view.find((n) => n.type === "button" && n.text().includes("Sửa hồ sơ")),
        null,
      );
      assert.equal(view.text().includes("Hồ sơ chưa có tài liệu PDF."), false);
      assert.equal(
        view
          .text()
          .includes(
            "Kiểm tra tên và liên hệ trước khi tải CV; sau đó không sửa được.",
          ),
        false,
      );
      assert.equal(
        view
          .text()
          .includes(
            "Hồ sơ đã có CV nên không sửa được. Nếu sai, gỡ khỏi danh sách rồi nạp lại CV; điểm đã chấm không chuyển theo.",
          ),
        false,
      );

      // 3. Click Thử lại with empty PDF response -> Sửa hồ sơ becomes available.
      const retryBtn = view.find(
        (n) => n.type === "button" && n.text().trim() === "Thử lại",
      );
      assert.ok(retryBtn);
      retryBtn.props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text().includes("Sửa hồ sơ"),
          ) !== null,
      );
    } finally {
      firstPdfGate.resolve();
      view.unmount();
      clearScreenMemory();
    }
  }

  // Scenario B: 503 -> Tải lại in CandidatePdfs returns 1 PDF -> stays locked with has-CV explanation.
  {
    let pdfCall = 0;
    const env = makeAuditCandidateEnv({
      name: "cham3-present",
      records: new Map([[cand.id, cand]]),
      onPdfs: async () => {
        pdfCall += 1;
        if (pdfCall === 1) {
          return {
            response: { ok: false, status: 503 },
            error: { code: "STORAGE_BUSY", message: "Kho tài liệu đang bận." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              {
                id: "doc-cham-3",
                revision: 1,
                version_number: 1,
                file_name: "cv.pdf",
                page_count: 1,
                removed_at: null,
                invalidated_at: null,
                security_state: "not_required",
                integrity_verified_at: "2026-12-20T09:00:00Z",
              },
            ],
            next_after: null,
          },
        };
      },
    });
    clearScreenMemory();
    const view = mount(
      () =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: cand.id,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked: false,
          }),
        ),
      {},
    );
    try {
      await view.waitFor(() =>
        view.text().includes("Chưa kiểm tra được danh sách CV"),
      );
      view
        .find((n) => n.type === "button" && n.text().includes("Tải lại"))
        .props.onClick();
      await view.flush();
      await view.waitFor(() =>
        view
          .text()
          .includes(
            "Hồ sơ đã có CV nên không sửa được. Nếu sai, gỡ khỏi danh sách rồi nạp lại CV; điểm đã chấm không chuyển theo.",
          ),
      );
      assert.equal(
        view.find((n) => n.type === "button" && n.text().includes("Sửa hồ sơ")),
        null,
      );
    } finally {
      view.unmount();
      clearScreenMemory();
    }
  }
});

test("hanhtrinh-3: CandidateWorkspace never gets stuck pending after 403 during an in-flight save", async () => {
  const {
    CandidateWorkspace,
    CandidateRequestError,
    candidateCommands,
    clearScreenMemory,
  } = loadPeopleModules();

  async function submitRenewal(view) {
    await view.waitFor(
      () =>
        view.find(
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Gia hạn đồng ý" &&
            !n.props.disabled,
        ) !== null,
    );
    view
      .find((n) => n.type === "button" && n.text().trim() === "Gia hạn đồng ý")
      .props.onClick();
    await view.flush();
    const dialog = () => view.find((n) => n.props.role === "dialog");
    findInNode(
      dialog(),
      (n) =>
        n.type === "textarea" &&
        n.props["aria-label"] === "Ứng viên đã đồng ý lại bằng cách nào",
    ).props.onChange({ target: { value: "Trả lời email" } });
    await view.flush();
    findInNode(
      dialog(),
      (n) => n.props?.["data-field"] === "consent_confirmed",
    ).props.onClick();
    await view.flush();
    findInNode(
      dialog(),
      (n) => n.type === "form" && n.props["aria-label"] === "Gia hạn đồng ý",
    ).props.onSubmit({ preventDefault() {} });
    await view.flush();
  }

  // Case 1: focus refresh gets 200 from /staff/v1/access and 403 CANDIDATE_ACCESS_DENIED from client.duplicates.
  {
    const base = makeAuditCandidate({ id: "cand-ht3-a", revision: 2 });
    const records = new Map([[base.id, base]]);
    const renewGate = makeDeferred();
    let denyDuplicates = false;
    const env = makeAuditCandidateEnv({
      name: "ht3-record-denied",
      records,
      onDuplicates: async () => {
        if (denyDuplicates) {
          throw new CandidateRequestError(403, {
            code: "CANDIDATE_ACCESS_DENIED",
            message: "Không còn quyền xem hồ sơ này.",
            field: null,
            action: null,
            errors: [],
          });
        }
        return { items: [], limit: 10, automatic_merge: false };
      },
      onRenew: async (_id, body) => {
        await renewGate.promise;
        const renewed = makeAuditCandidate({
          ...base,
          revision: 3,
          consent_expires_at: body.consent_expires_at,
        });
        records.set(base.id, renewed);
        return { candidate: renewed, replayed: false };
      },
    });
    clearScreenMemory();
    const view = mount(
      () =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: base.id,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked: false,
          }),
        ),
      {},
    );
    try {
      await submitRenewal(view);
      assert.ok(view.text().includes("Đang chờ kết quả lưu"));

      denyDuplicates = true;
      globalThis.window.dispatchEvent(new Event("focus"));
      await view.waitFor(() =>
        view.text().includes("Không còn quyền xem hồ sơ này."),
      );
      assert.equal(
        view.text().includes("Chưa có quyền xem hồ sơ ứng viên"),
        false,
      );

      denyDuplicates = false;
      renewGate.resolve();
      await view.waitFor(
        () =>
          !view.text().includes("Đang chờ kết quả lưu") &&
          view.text().includes("Đã gia hạn đồng ý đến"),
      );
      const listBtn = view.find(
        (n) => n.type === "button" && n.text().includes("Danh sách ứng viên"),
      );
      assert.equal(listBtn?.props.disabled, false);
    } finally {
      renewGate.resolve();
      candidateCommands.purge(env.session);
      view.unmount();
      clearScreenMemory();
    }
  }

  // Case 2: roleAccess drops to null while blocked=false and POST settles -> clicking Kiểm tra lại quyền completes save and unlocks UI.
  {
    const base = makeAuditCandidate({ id: "cand-ht3-b", revision: 2 });
    const records = new Map([[base.id, base]]);
    const renewGate = makeDeferred();
    let accessDenied = false;
    const env = makeAuditCandidateEnv({
      name: "ht3-role-denied",
      records,
      onAccess: async (identity) => {
        if (accessDenied) {
          return {
            response: { ok: false, status: 403 },
            error: { code: "PERMISSION_DENIED", message: "Tạm mất quyền." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            identity,
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      },
      onRenew: async (_id, body) => {
        await renewGate.promise;
        const renewed = makeAuditCandidate({
          ...base,
          revision: 3,
          consent_expires_at: body.consent_expires_at,
        });
        records.set(base.id, renewed);
        return { candidate: renewed, replayed: false };
      },
    });
    clearScreenMemory();
    const view = mount(
      () =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: base.id,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked: false,
          }),
        ),
      {},
    );
    try {
      await submitRenewal(view);
      assert.ok(view.text().includes("Đang chờ kết quả lưu"));

      accessDenied = true;
      globalThis.window.dispatchEvent(new Event("focus"));
      await view.waitFor(() =>
        view.text().includes("Chưa có quyền xem hồ sơ ứng viên"),
      );

      // POST finishes while canWrite is false (blocked is still false).
      renewGate.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));

      // Re-check permissions -> observe re-attaches, completes save, unlocks Danh sách ứng viên.
      accessDenied = false;
      view
        .find(
          (n) =>
            n.type === "button" && n.text().trim() === "Kiểm tra lại quyền",
        )
        .props.onClick();
      await view.flush();

      await view.waitFor(
        () =>
          !view.text().includes("Đang chờ kết quả lưu") &&
          !view.text().includes("Chưa biết đã lưu được chưa") &&
          view.text().includes("Đã gia hạn đồng ý đến"),
      );
      const listBtn = view.find(
        (n) => n.type === "button" && n.text().includes("Danh sách ứng viên"),
      );
      assert.equal(listBtn?.props.disabled, false);
    } finally {
      renewGate.resolve();
      candidateCommands.purge(env.session);
      view.unmount();
      clearScreenMemory();
    }
  }
});

test("nap-9: CandidateWorkspace keeps IntakePositionDialog state across transient blocked without fetching while blocked and closes on real revocation", async () => {
  const { CandidateWorkspace, clearScreenMemory } = loadPeopleModules();

  const pos1 = makeAuditPosition({ id: "pos-p1", title: "Backend Junior" });
  const pos2a = makeAuditPosition({ id: "pos-p2a", title: "Backend Senior" });
  const pos2b = makeAuditPosition({ id: "pos-p2b", title: "Backend Lead" });
  const fullPermissions = [
    "candidate.read",
    "candidate.write",
    "position.read",
  ];
  let accessGate = null;
  let currentPermissions = fullPermissions;
  const positionCalls = [];

  const env = makeAuditCandidateEnv({
    name: "nap9-intake",
    permissions: fullPermissions,
    records: new Map([["cand-1", makeAuditCandidate()]]),
    onAccess: async (identity) => {
      if (accessGate) return accessGate.promise;
      return {
        response: { ok: true, status: 200 },
        data: { identity, permissions: currentPermissions },
      };
    },
    onPositions: async (options) => {
      const query = options?.params?.query ?? {};
      positionCalls.push(query);
      if (query.after === "cur-2") {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [pos2a, pos2b],
            next_after: null,
            limit: 25,
            constraints: { search_characters: 120 },
          },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [pos1],
          next_after: "cur-2",
          limit: 25,
          constraints: { search_characters: 120 },
        },
      };
    },
  });

  clearScreenMemory();
  const view = mount(
    ({ blocked }) =>
      h(
        PdfUploads,
        { session: env.session, progressIntervalMs: 1000 },
        h(CandidateWorkspace, {
          session: env.session,
          client: env.client,
          access: env.access,
          selectedId: null,
          onSelect: () => {},
          onOpenPositions: () => {},
          blocked,
        }),
      ),
    { blocked: false },
  );

  const dialog = () => view.find((n) => n.props.role === "dialog");
  const searchInput = () =>
    findInNode(
      dialog(),
      (n) => n.type === "input" && n.props.type === "search",
    );
  const continueBtn = () =>
    findInNode(
      dialog(),
      (n) => n.type === "button" && n.text().trim() === "Tiếp tục",
    );
  const radioByTitle = (title) =>
    findInNode(
      dialog(),
      (n) => n.props.role === "radio" && n.text().includes(title),
    );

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
    await view.flush();
    await view.waitFor(() => radioByTitle("Backend Junior") !== null);

    // Search "Backend", go to page 2, and select the 2nd ready position (Backend Lead).
    searchInput().props.onChange({ target: { value: "Backend" } });
    await view.flush();
    findInNode(dialog(), (n) => n.type === "form").props.onSubmit({
      preventDefault() {},
    });
    await view.flush();
    await view.waitFor(() => {
      const nextBtn = findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Trang tiếp",
      );
      return (
        positionCalls.some((q) => q.q === "Backend") &&
        nextBtn !== null &&
        nextBtn.props["aria-disabled"] === undefined &&
        radioByTitle("Backend Junior") !== null
      );
    });

    findInNode(
      dialog(),
      (n) => n.type === "button" && n.text().trim() === "Trang tiếp",
    ).props.onClick();
    await view.flush();
    await view.waitFor(() => radioByTitle("Backend Lead") !== null);

    radioByTitle("Backend Lead").props.onClick();
    await view.flush();
    assert.equal(radioByTitle("Backend Lead")?.props["aria-checked"], true);
    assert.equal(continueBtn()?.props.disabled, false);

    // 1. Transient blocked=true: dialog stays mounted, search kept, Continue disabled, no new positions GET.
    const callsBeforeBlock = positionCalls.length;
    accessGate = makeDeferred();
    view.rerender({ blocked: true });
    await view.flush();
    assert.ok(dialog(), "IntakePositionDialog must not unmount when blocked");
    assert.equal(searchInput()?.props.value, "Backend");
    assert.equal(continueBtn()?.props.disabled, true);
    assert.equal(positionCalls.length, callsBeforeBlock);

    // 2. blocked=false while /staff/v1/access is still pending (roleAccess === null): still kept, still no fetch.
    view.rerender({ blocked: false });
    await view.flush();
    await view.flush();
    assert.ok(dialog());
    assert.equal(searchInput()?.props.value, "Backend");
    assert.equal(continueBtn()?.props.disabled, true);
    assert.equal(positionCalls.length, callsBeforeBlock);

    // 3. /staff/v1/access resolves with full permissions: stays on page 2 with keyword and Backend Lead selected.
    accessGate.resolve({
      response: { ok: true, status: 200 },
      data: { identity: env.session.identity(), permissions: fullPermissions },
    });
    accessGate = null;
    await view.waitFor(
      () =>
        continueBtn()?.props.disabled === false &&
        radioByTitle("Backend Lead")?.props["aria-checked"] === true,
    );
    assert.equal(searchInput()?.props.value, "Backend");
    assert.ok((dialog()?.text() ?? "").includes("Trang 2"));

    // 4. Real revocation (missing position.read) closes dialog and prevents zombie reopen on next blocked toggle.
    accessGate = makeDeferred();
    view.rerender({ blocked: true });
    await view.flush();
    view.rerender({ blocked: false });
    await view.flush();
    currentPermissions = ["candidate.read", "candidate.write"];
    accessGate.resolve({
      response: { ok: true, status: 200 },
      data: {
        identity: env.session.identity(),
        permissions: currentPermissions,
      },
    });
    accessGate = null;
    await view.waitFor(() => dialog() === null);

    // Subsequent blocked true -> false with permissions restored must NOT reopen the closed dialog.
    currentPermissions = fullPermissions;
    view.rerender({ blocked: true });
    await view.flush();
    view.rerender({ blocked: false });
    await view.flush();
    await view.waitFor(
      () =>
        view.find(
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Nạp CV" &&
            !n.props.disabled,
        ) !== null,
    );
    assert.equal(dialog(), null);
  } finally {
    accessGate?.resolve({
      response: { ok: true, status: 200 },
      data: { identity: env.session.identity(), permissions: fullPermissions },
    });
    view.unmount();
    clearScreenMemory();
  }
});

test("cham-3 (edit dialog): preserves draft across blocked recovery when PDFs return 503 or load() is pending/failed, disables save until confirmed, and saves after retry", async () => {
  const {
    CandidateWorkspace,
    CandidateRequestError,
    candidateCommands,
    clearScreenMemory,
  } = loadPeopleModules();

  const allPolicyPins = [
    "source",
    "consent",
    "retention",
    "erasure",
    "resource",
  ].map((kind) => ({
    id: `pol-${kind}`,
    kind,
    version: "v1",
    owner_role: "agency-admin",
    expires_at: "2099-01-01T00:00:00+07:00",
  }));

  async function fillEditForm(view, nextName) {
    const dialog = () => view.find((n) => n.props.role === "dialog");
    findInNode(
      dialog(),
      (n) => n.type === "input" && n.props["aria-label"] === "Họ và tên",
    ).props.onChange({ target: { value: nextName } });
    await view.flush();
    findInNode(
      dialog(),
      (n) =>
        n.type === "textarea" && n.props["aria-label"] === "Lý do hiệu chỉnh",
    ).props.onChange({ target: { value: "Sửa thông tin liên hệ" } });
    await view.flush();
    findInNode(
      dialog(),
      (n) => n.props?.["data-field"] === "consent_confirmed",
    ).props.onClick();
    await view.flush();
    findInNode(
      dialog(),
      (n) => n.props?.["data-field"] === "synthetic",
    ).props.onClick();
    await view.flush();
    findInNode(
      dialog(),
      (n) =>
        n.props.role === "checkbox" &&
        String(n.props.id ?? "").endsWith("-scope_change_confirmed"),
    ).props.onClick();
    await view.flush();
  }

  // Scenario A: pdfs 503 after blocked true -> false keeps edit dialog & draft; retry empty enables save.
  {
    const base = makeAuditCandidate({
      id: "cand-edit-503",
      display_name: "Ứng viên Gốc",
      policy_pins: allPolicyPins,
    });
    const records = new Map([[base.id, base]]);
    const editCalls = [];
    let pdfMode = "empty";
    const env = makeAuditCandidateEnv({
      name: "cham3-edit-503",
      records,
      onPdfs: async () => {
        if (pdfMode === "503") {
          return {
            response: { ok: false, status: 503 },
            error: { code: "STORAGE_BUSY", message: "Kho tài liệu đang bận." },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      },
      onEdit: async (id, body, key) => {
        editCalls.push({ id, body: structuredClone(body), key });
        const updated = {
          ...records.get(id),
          display_name: body.display_name,
          revision: records.get(id).revision + 1,
        };
        records.set(id, updated);
        return { candidate: updated, replayed: false };
      },
    });

    clearScreenMemory();
    const view = mount(
      ({ blocked }) =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: base.id,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked,
          }),
        ),
      { blocked: false },
    );
    const dialog = () => view.find((n) => n.props.role === "dialog");
    const nameInput = () =>
      findInNode(
        dialog(),
        (n) => n.type === "input" && n.props["aria-label"] === "Họ và tên",
      );
    const saveButton = () =>
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Lưu ứng viên",
      );
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Sửa hồ sơ") &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text().includes("Sửa hồ sơ"))
        .props.onClick();
      await view.flush();
      await fillEditForm(view, "Ứng viên Đã Sửa");

      pdfMode = "503";
      view.rerender({ blocked: true });
      await view.flush();
      view.rerender({ blocked: false });
      await view.flush();

      await view.waitFor(() =>
        (dialog()?.text() ?? "").includes("Chưa kiểm tra được danh sách CV"),
      );
      assert.ok(dialog());
      assert.equal(nameInput()?.props.value, "Ứng viên Đã Sửa");
      assert.equal(saveButton()?.props.disabled, true);

      findInNode(dialog(), (n) => n.type === "form").props.onSubmit({
        preventDefault() {},
      });
      await view.flush();
      assert.equal(editCalls.length, 0);

      pdfMode = "empty";
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Thử lại",
      ).props.onClick();
      await view.flush();

      await view.waitFor(
        () =>
          saveButton()?.props.disabled === false &&
          !(dialog()?.text() ?? "").includes("Chưa kiểm tra được danh sách CV"),
      );
      findInNode(dialog(), (n) => n.type === "form").props.onSubmit({
        preventDefault() {},
      });
      await view.flush();

      await view.waitFor(
        () => dialog() === null && view.text().includes("Đã lưu thay đổi."),
      );
      assert.equal(editCalls.length, 1);
      assert.equal(editCalls[0].body.display_name, "Ứng viên Đã Sửa");
    } finally {
      candidateCommands.purge(env.session);
      view.unmount();
      clearScreenMemory();
    }
  }

  // Scenario B: load() pending then 503 after blocked recovery disables Save, explains why, and saves after Retry.
  {
    const base = makeAuditCandidate({
      id: "cand-edit-load503",
      display_name: "Ứng viên Chờ",
      policy_pins: allPolicyPins,
    });
    const records = new Map([[base.id, base]]);
    const editCalls = [];
    let getGate = null;
    let failGet = false;
    const env = makeAuditCandidateEnv({
      name: "cham3-edit-load503",
      records,
      onGet: async (id) => {
        if (getGate) await getGate.promise;
        if (failGet) {
          throw new CandidateRequestError(503, {
            code: "CANDIDATE_SERVICE_UNAVAILABLE",
            message: "Dịch vụ tạm bận.",
            field: null,
            action: "retry_same_command",
            errors: [],
          });
        }
        return records.get(id);
      },
      onEdit: async (id, body, key) => {
        editCalls.push({ id, body: structuredClone(body), key });
        const updated = {
          ...records.get(id),
          display_name: body.display_name,
          revision: records.get(id).revision + 1,
        };
        records.set(id, updated);
        return { candidate: updated, replayed: false };
      },
    });

    clearScreenMemory();
    const view = mount(
      ({ blocked }) =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: base.id,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked,
          }),
        ),
      { blocked: false },
    );
    const dialog = () => view.find((n) => n.props.role === "dialog");
    const nameInput = () =>
      findInNode(
        dialog(),
        (n) => n.type === "input" && n.props["aria-label"] === "Họ và tên",
      );
    const saveButton = () =>
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Lưu ứng viên",
      );
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Sửa hồ sơ") &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text().includes("Sửa hồ sơ"))
        .props.onClick();
      await view.flush();
      await fillEditForm(view, "Ứng viên Sau Khôi Phục");

      getGate = makeDeferred();
      failGet = true;
      view.rerender({ blocked: true });
      await view.flush();
      view.rerender({ blocked: false });
      await view.flush();

      await view.waitFor(() =>
        (dialog()?.text() ?? "").includes("Đang kiểm tra danh sách CV"),
      );
      assert.equal(saveButton()?.props.disabled, true);
      findInNode(dialog(), (n) => n.type === "form").props.onSubmit({
        preventDefault() {},
      });
      await view.flush();
      assert.equal(editCalls.length, 0);

      getGate.resolve();
      getGate = null;
      await view.waitFor(() =>
        (dialog()?.text() ?? "").includes("Chưa kiểm tra được danh sách CV"),
      );
      assert.equal(nameInput()?.props.value, "Ứng viên Sau Khôi Phục");
      assert.equal(saveButton()?.props.disabled, true);

      failGet = false;
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Thử lại",
      ).props.onClick();
      await view.flush();

      await view.waitFor(() => saveButton()?.props.disabled === false);
      findInNode(dialog(), (n) => n.type === "form").props.onSubmit({
        preventDefault() {},
      });
      await view.flush();

      await view.waitFor(
        () => dialog() === null && view.text().includes("Đã lưu thay đổi."),
      );
      assert.equal(editCalls.length, 1);
      assert.equal(editCalls[0].body.display_name, "Ứng viên Sau Khôi Phục");
    } finally {
      getGate?.resolve();
      candidateCommands.purge(env.session);
      view.unmount();
      clearScreenMemory();
    }
  }

  // Scenario C: retry returns an actual CV (present) -> edit dialog closes cleanly.
  {
    const base = makeAuditCandidate({
      id: "cand-edit-present",
      policy_pins: allPolicyPins,
    });
    let pdfMode = "empty";
    const env = makeAuditCandidateEnv({
      name: "cham3-edit-present",
      records: new Map([[base.id, base]]),
      onPdfs: async () => {
        if (pdfMode === "503") {
          return {
            response: { ok: false, status: 503 },
            error: { code: "STORAGE_BUSY", message: "Kho tài liệu đang bận." },
          };
        }
        if (pdfMode === "present") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  id: "doc-present",
                  revision: 1,
                  version_number: 1,
                  file_name: "cv.pdf",
                  page_count: 1,
                  removed_at: null,
                  invalidated_at: null,
                  security_state: "not_required",
                  integrity_verified_at: "2026-12-20T09:00:00Z",
                },
              ],
              next_after: null,
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      },
    });
    clearScreenMemory();
    const view = mount(
      ({ blocked }) =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: base.id,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked,
          }),
        ),
      { blocked: false },
    );
    const dialog = () => view.find((n) => n.props.role === "dialog");
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Sửa hồ sơ") &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text().includes("Sửa hồ sơ"))
        .props.onClick();
      await view.flush();

      pdfMode = "503";
      view.rerender({ blocked: true });
      await view.flush();
      view.rerender({ blocked: false });
      await view.flush();
      await view.waitFor(() =>
        (dialog()?.text() ?? "").includes("Chưa kiểm tra được danh sách CV"),
      );

      pdfMode = "present";
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Thử lại",
      ).props.onClick();
      await view.flush();
      await view.waitFor(() => dialog() === null);
    } finally {
      candidateCommands.purge(env.session);
      view.unmount();
      clearScreenMemory();
    }
  }
});

test("nap-9 (access 503 and 403): IntakePositionDialog offers access retry on 503 and closes immediately on 403", async () => {
  const { CandidateWorkspace, clearScreenMemory } = loadPeopleModules();

  const pos1 = makeAuditPosition({ id: "pos-1", title: "Backend Junior" });
  const pos2a = makeAuditPosition({ id: "pos-2a", title: "Backend Senior" });
  const pos2b = makeAuditPosition({ id: "pos-2b", title: "Backend Lead" });
  const fullPermissions = [
    "candidate.read",
    "candidate.write",
    "position.read",
  ];

  // Case A: access 503 after blocked true -> false keeps search/page/selection with retry calling loadAccess;
  //         retry -> 200 restores Continue; retry -> 403 closes dialog and clears intakeState.
  {
    let accessMode = "ok";
    const positionCalls = [];
    const env = makeAuditCandidateEnv({
      name: "nap9-access-503",
      permissions: fullPermissions,
      records: new Map([["cand-1", makeAuditCandidate()]]),
      onAccess: async (identity) => {
        if (accessMode === "503") {
          return {
            response: { ok: false, status: 503 },
            error: {
              code: "SERVICE_UNAVAILABLE",
              message: "Dịch vụ quyền tạm bận.",
            },
          };
        }
        if (accessMode === "403") {
          return {
            response: { ok: false, status: 403 },
            error: {
              code: "PERMISSION_DENIED",
              message: "Không có quyền truy cập.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { identity, permissions: fullPermissions },
        };
      },
      onPositions: async (options) => {
        const query = options?.params?.query ?? {};
        positionCalls.push(query);
        if (query.after === "cur-2") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [pos2a, pos2b],
              next_after: null,
              limit: 25,
              constraints: { search_characters: 120 },
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [pos1],
            next_after: "cur-2",
            limit: 25,
            constraints: { search_characters: 120 },
          },
        };
      },
    });

    clearScreenMemory();
    const view = mount(
      ({ blocked }) =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: null,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked,
          }),
        ),
      { blocked: false },
    );
    const dialog = () => view.find((n) => n.props.role === "dialog");
    const searchInput = () =>
      findInNode(
        dialog(),
        (n) => n.type === "input" && n.props.type === "search",
      );
    const continueBtn = () =>
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Tiếp tục",
      );
    const radioByTitle = (title) =>
      findInNode(
        dialog(),
        (n) => n.props.role === "radio" && n.text().includes(title),
      );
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
      await view.flush();
      await view.waitFor(() => radioByTitle("Backend Junior") !== null);

      searchInput().props.onChange({ target: { value: "Backend" } });
      await view.flush();
      findInNode(dialog(), (n) => n.type === "form").props.onSubmit({
        preventDefault() {},
      });
      await view.flush();
      await view.waitFor(() => {
        const nextBtn = findInNode(
          dialog(),
          (n) => n.type === "button" && n.text().trim() === "Trang tiếp",
        );
        return (
          positionCalls.some((q) => q.q === "Backend") &&
          nextBtn !== null &&
          nextBtn.props["aria-disabled"] === undefined
        );
      });
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Trang tiếp",
      ).props.onClick();
      await view.flush();
      await view.waitFor(() => radioByTitle("Backend Lead") !== null);
      radioByTitle("Backend Lead").props.onClick();
      await view.flush();

      const callsBefore = positionCalls.length;
      accessMode = "503";
      view.rerender({ blocked: true });
      await view.flush();
      view.rerender({ blocked: false });
      await view.flush();

      await view.waitFor(() =>
        (dialog()?.text() ?? "").includes("Chưa kiểm tra được quyền hiện tại"),
      );
      assert.equal(
        (dialog()?.text() ?? "").includes("Hộp thoại tự mở lại khi có kết nối"),
        false,
      );
      assert.equal(searchInput()?.props.value, "Backend");
      assert.equal(continueBtn()?.props.disabled, true);
      assert.equal(positionCalls.length, callsBefore);

      // Retry succeeds (200) -> Continue re-enables with search, page 2 and Backend Lead preserved.
      accessMode = "ok";
      const retryBtn = findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại quyền",
      );
      assert.ok(retryBtn);
      retryBtn.props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          continueBtn()?.props.disabled === false &&
          radioByTitle("Backend Lead")?.props["aria-checked"] === true,
      );
      assert.equal(searchInput()?.props.value, "Backend");
      assert.ok((dialog()?.text() ?? "").includes("Trang 2"));

      // 503 again, then retry gets 403 -> dialog unmounts and stays closed after later access recovery.
      accessMode = "503";
      view.rerender({ blocked: true });
      await view.flush();
      view.rerender({ blocked: false });
      await view.flush();
      await view.waitFor(() =>
        (dialog()?.text() ?? "").includes("Chưa kiểm tra được quyền hiện tại"),
      );

      accessMode = "403";
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại quyền",
      ).props.onClick();
      await view.flush();
      await view.waitFor(() => dialog() === null);

      accessMode = "ok";
      view
        .find(
          (n) =>
            n.type === "button" && n.text().trim() === "Kiểm tra lại quyền",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Nạp CV" &&
              !n.props.disabled,
          ) !== null,
      );
      assert.equal(dialog(), null);
    } finally {
      view.unmount();
      clearScreenMemory();
    }
  }

  // Case B: background refresh gets 403 on /staff/v1/access -> immediately closes dialog and hides positions/companies.
  {
    let accessMode = "ok";
    const env = makeAuditCandidateEnv({
      name: "nap9-access-403-bg",
      permissions: fullPermissions,
      records: new Map([["cand-1", makeAuditCandidate()]]),
      onAccess: async (identity) => {
        if (accessMode === "403") {
          return {
            response: { ok: false, status: 403 },
            error: {
              code: "PERMISSION_DENIED",
              message: "Không có quyền truy cập.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: { identity, permissions: fullPermissions },
        };
      },
      onPositions: async () => ({
        response: { ok: true, status: 200 },
        data: {
          items: [pos1],
          next_after: null,
          limit: 25,
          constraints: { search_characters: 120 },
        },
      }),
    });

    clearScreenMemory();
    const view = mount(
      () =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: null,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked: false,
          }),
        ),
      {},
    );
    const dialog = () => view.find((n) => n.props.role === "dialog");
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
      await view.flush();
      await view.waitFor(
        () =>
          (dialog()?.text() ?? "").includes("Backend Junior") &&
          (dialog()?.text() ?? "").includes("Công ty Phương Đông"),
      );

      accessMode = "403";
      globalThis.window.dispatchEvent(new Event("focus"));
      await view.waitFor(() => dialog() === null);
      assert.equal(view.text().includes("Backend Junior"), false);
      assert.equal(view.text().includes("Công ty Phương Đông"), false);
      assert.ok(view.text().includes("Chưa có quyền xem hồ sơ ứng viên"));

      // Restoring permissions must not reopen the refused dialog.
      accessMode = "ok";
      view
        .find(
          (n) =>
            n.type === "button" && n.text().trim() === "Kiểm tra lại quyền",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Nạp CV" &&
              !n.props.disabled,
          ) !== null,
      );
      assert.equal(dialog(), null);
    } finally {
      view.unmount();
      clearScreenMemory();
    }
  }
});

test("nguoi-2 (useCompanyRefresh): pairs each refreshed page with the effect's captured pageKey and drops stale page refresh after pageKey change", async () => {
  const { useCompanyRefresh } = loadTsxModule(
    "apps/desktop/src/companies/use-refresh.ts",
  );
  const { CompanyRequestScope, staffAuthorityKey } = loadTsxModule(
    "packages/api-client/src/company.ts",
  );

  const page1Data = {
    items: [makeAuditCompany({ id: "co-1", name: "Công ty Trang 1" })],
    next_after: "cur-2",
    constraints: AUDIT_COMPANY_CONSTRAINTS,
  };
  const page2Data = {
    items: [makeAuditCompany({ id: "co-2", name: "Công ty Trang 2" })],
    next_after: null,
    constraints: AUDIT_COMPANY_CONSTRAINTS,
  };
  let session;
  session = makeSessionDouble("company-refresh-key", {
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: {
            identity: session.identity(),
            permissions: ["company.read", "company.write"],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async () => ({ response: { ok: false, status: 404 }, error: {} }),
  });

  let nextGate = null;
  let onListStarted = null;
  const repository = {
    list: async (_q, _archived, after) => {
      onListStarted?.();
      if (nextGate) {
        const gate = nextGate;
        nextGate = null;
        await gate.promise;
      }
      return after === "cur-2" ? page2Data : page1Data;
    },
    get: async () => {
      throw new Error("unexpected get");
    },
  };
  const scope = new CompanyRequestScope();
  const remembered = new Map();
  const received = [];

  function Probe({ query, pageKey }) {
    const [, setTick] = HarnessReact.useState(0);
    const submittingRef = HarnessReact.useRef(false);
    const editorRef = HarnessReact.useRef(null);
    const commandRef = HarnessReact.useRef(null);
    useCompanyRefresh({
      enabled: true,
      authority: staffAuthorityKey(session),
      blocked: false,
      selectedId: null,
      query,
      pageKey,
      session,
      repository,
      scope,
      remembered,
      submittingRef,
      editorRef,
      commandRef,
      onRoleAccess: () => {},
      onWriteRevoked: () => {},
      onReadRevoked: () => {},
      onCompany: () => {},
      onPage: (entry) => {
        received.push(entry);
        setTick((value) => value + 1);
      },
      onConflict: () => {},
      onStale: () => {},
      onAuthorityLost: () => {},
    });
    return h("div", null, `${pageKey}:${String(received.length)}`);
  }

  const q1 = { q: "", archived: false, after: null, before: [], serial: 0 };
  const q2 = {
    q: "",
    archived: false,
    after: "cur-2",
    before: [null],
    serial: 0,
  };
  const view = mount(Probe, { query: q1, pageKey: "key-p1" });
  const gates = [];
  try {
    // 1. Refresh on page 1 publishes { key: "key-p1", data: page1Data }.
    globalThis.window.dispatchEvent(new Event("focus"));
    await view.waitFor(() => received.length === 1);
    assert.equal(received[0].key, "key-p1");
    assert.equal(received[0].data, page1Data);

    // 2. Switching to page 2 while page 1's refresh is in flight cancels page 1 so its rows never land under key-p2.
    const staleGate = makeDeferred();
    const listStarted = makeDeferred();
    gates.push(staleGate, listStarted);
    nextGate = staleGate;
    onListStarted = () => {
      onListStarted = null;
      listStarted.resolve();
    };
    globalThis.window.dispatchEvent(new Event("focus"));
    await listStarted.promise;

    view.rerender({ query: q2, pageKey: "key-p2" });
    await view.flush();
    staleGate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await view.flush();
    assert.equal(received.length, 1);

    // 3. Subsequent refresh on page 2 publishes { key: "key-p2", data: page2Data }.
    globalThis.window.dispatchEvent(new Event("focus"));
    await view.waitFor(() => received.length === 2);
    assert.equal(received[1].key, "key-p2");
    assert.equal(received[1].data, page2Data);
  } finally {
    gates.forEach((g) => g.resolve());
    view.unmount();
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

test("CandidateWorkspace keeps IntakeDialog (with batch and runKey) and CandidateEditorDialog mounted on transient accessFailed (503) and closes on 403", async () => {
  const { CandidateWorkspace, clearScreenMemory } = loadPeopleModules();
  const { intakeFor } = loadTsxModule("apps/desktop/src/screening/store.ts");

  const fullPermissions = [
    "candidate.read",
    "candidate.write",
    "position.read",
  ];
  const readyPos = makeAuditPosition({
    id: "pos-l1",
    title: "Kỹ sư Backend",
    company_name: "Công ty Phương Đông",
  });

  // Part 1: IntakeDialog stays mounted with rows, edited name, locked title, and runKey on access 503.
  {
    const metadata = makeAuditCandidateMetadata();
    let accessMode = "ok";
    let failCreateRun = true;
    const runCreateKeys = [];
    let session;
    session = makeSessionDouble("l1-intake-503", {
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/access") {
          if (accessMode === "503") {
            return {
              response: { ok: false, status: 503 },
              error: {
                code: "SERVICE_UNAVAILABLE",
                message: "Dịch vụ quyền tạm bận.",
              },
            };
          }
          if (accessMode === "403") {
            return {
              response: { ok: false, status: 403 },
              error: {
                code: "PERMISSION_DENIED",
                message: "Không có quyền truy cập.",
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: fullPermissions,
            },
          };
        }
        if (apiPath === "/staff/v1/positions") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [readyPos],
              next_after: null,
              limit: 25,
              constraints: { search_characters: 120 },
            },
          };
        }
        if (apiPath === "/staff/v1/candidates/metadata") {
          return { response: { ok: true, status: 200 }, data: metadata };
        }
        if (apiPath === "/staff/v1/intake/limits") {
          return {
            response: { ok: true, status: 200 },
            data: { max_bytes: 10 * 1024 * 1024 },
          };
        }
        if (apiPath === "/staff/v1/candidates") {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after: null },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath, options) => {
        if (apiPath === "/staff/v1/intake/preview") {
          return {
            response: { ok: true, status: 200 },
            data: {
              display_name: "",
              contacts: [{ kind: "email", value: "mot@example.test" }],
            },
          };
        }
        if (apiPath === "/staff/v1/screening-runs") {
          runCreateKeys.push(options.params.header["Idempotency-Key"]);
          if (failCreateRun) {
            return {
              response: { ok: false, status: 503 },
              error: { code: "UPSTREAM_TIMEOUT", message: "Mất kết nối." },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: { run: { id: "run-l1" } },
          };
        }
        if (apiPath === "/staff/v1/candidates") {
          return {
            response: { ok: false, status: 401 },
            error: { code: "AUTH_DENIED", message: "Dừng kiểm thử." },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const client = {
      metadata: async () => metadata,
      list: async () => ({
        items: [],
        next_after: null,
        limit: 20,
        constraints: metadata.constraints,
      }),
      get: async () => {
        throw new Error("unexpected get");
      },
      history: async () => ({
        items: [],
        next_after_revision: null,
        limit: 25,
      }),
      duplicates: async () => ({
        items: [],
        limit: 10,
        automatic_merge: false,
      }),
      create: async () => {
        throw new Error("unexpected create");
      },
      edit: async () => {
        throw new Error("unexpected edit");
      },
      archive: async () => {
        throw new Error("unexpected archive");
      },
      restore: async () => {
        throw new Error("unexpected restore");
      },
      withdraw: async () => {
        throw new Error("unexpected withdraw");
      },
      renew: async () => {
        throw new Error("unexpected renew");
      },
    };
    const access = {
      configuration: PEOPLE_TEST_CONFIG,
      recheck: async () => true,
    };

    clearScreenMemory();
    const view = mount(
      ({ blocked }) =>
        h(
          PdfUploads,
          { session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session,
            client,
            access,
            selectedId: null,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked,
          }),
        ),
      { blocked: false },
    );
    const dialog = () => view.find((n) => n.props.role === "dialog");
    const openIntakeDialog = async () => {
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
        const nextBtn = findInNode(
          dialog(),
          (n) => n.type === "button" && n.text().trim() === "Tiếp tục",
        );
        return nextBtn !== null && !nextBtn.props.disabled;
      });
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Tiếp tục",
      ).props.onClick();
      await view.waitFor(
        () =>
          findInNode(
            dialog(),
            (n) =>
              n.type === "input" &&
              n.props["aria-label"] === "Tên lượt sàng lọc",
          ) !== null &&
          !(dialog()?.text() ?? "").includes("Đang tải chính sách ứng viên"),
      );
    };
    try {
      await openIntakeDialog();

      const picker = findInNode(
        dialog(),
        (n) => n.type === "input" && n.props.type === "file",
      );
      assert.ok(picker);
      picker.props.onChange({
        target: {
          files: [
            new File(["%PDF-1.4"], "cv-1.pdf", { type: "application/pdf" }),
          ],
          value: "",
        },
      });
      await view.waitFor(
        () =>
          (dialog()?.text() ?? "").includes("Bắt đầu nạp 1 CV") &&
          findInNode(
            dialog(),
            (n) => n.props["aria-label"] === "Họ và tên của cv-1.pdf",
          ) !== null &&
          !(dialog()?.text() ?? "").includes("Đang kiểm tra trùng"),
      );

      findInNode(
        dialog(),
        (n) => n.props["aria-label"] === "Họ và tên của cv-1.pdf",
      ).props.onChange({ target: { value: "Nguyễn Đã Giữ" } });
      await view.flush();

      findInNode(
        dialog(),
        (n) => n.props["data-ready-toggle"] !== undefined,
      ).props.onClick();
      await view.flush();

      findInNode(
        dialog(),
        (n) =>
          n.props.role === "option" &&
          n.props["data-value"] === "candidate_provided",
      ).props.onClick({});
      await view.flush();
      findInNode(
        dialog(),
        (n) => n.props["data-field"] === "consent_confirmed",
      ).props.onClick();
      await view.flush();
      findInNode(
        dialog(),
        (n) => n.props["data-field"] === "synthetic",
      ).props.onClick();
      await view.flush();

      const intakeForm = () =>
        findInNode(
          dialog(),
          (n) => n.type === "form" && n.props["aria-label"] === "Nạp CV",
        );
      intakeForm().props.onSubmit({ preventDefault() {} });
      await view.flush();
      await view.waitFor(
        () =>
          runCreateKeys.length === 1 &&
          findInNode(
            dialog(),
            (n) =>
              n.type === "input" &&
              n.props["aria-label"] === "Tên lượt sàng lọc",
          )?.props.disabled === true,
      );

      // Outage: blocked true -> false, then /staff/v1/access returns 503 (accessFailed === true).
      accessMode = "503";
      view.rerender({ blocked: true });
      await view.flush();
      view.rerender({ blocked: false });
      await view.flush();
      await view.waitFor(() =>
        view.text().includes("Chưa kiểm tra được quyền hiện tại"),
      );

      assert.ok(dialog(), "IntakeDialog must stay mounted on accessFailed");
      assert.ok((dialog()?.text() ?? "").includes("Bắt đầu nạp 1 CV"));
      assert.ok((dialog()?.text() ?? "").includes("cv-1.pdf"));
      assert.ok((dialog()?.text() ?? "").includes("Nguyễn Đã Giữ"));
      assert.equal(
        findInNode(
          dialog(),
          (n) =>
            n.type === "input" && n.props["aria-label"] === "Tên lượt sàng lọc",
        )?.props.disabled,
        true,
      );

      // Recover access -> exact same dialog & runKey stay intact and submit reuses Idempotency-Key.
      accessMode = "ok";
      view
        .find(
          (n) =>
            n.type === "button" && n.text().trim() === "Kiểm tra lại quyền",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () => !view.text().includes("Chưa kiểm tra được quyền hiện tại"),
      );
      assert.ok(dialog());
      assert.ok((dialog()?.text() ?? "").includes("Nguyễn Đã Giữ"));

      failCreateRun = false;
      intakeForm().props.onSubmit({ preventDefault() {} });
      await view.flush();
      await view.waitFor(() => runCreateKeys.length === 2 && dialog() === null);
      assert.equal(runCreateKeys[1], runCreateKeys[0]);
      intakeFor(session, "run-l1")?.stop();

      // Genuine 403 closes IntakeDialog immediately and does not reopen after later recovery.
      await openIntakeDialog();
      accessMode = "403";
      view.rerender({ blocked: true });
      await view.flush();
      view.rerender({ blocked: false });
      await view.flush();
      await view.waitFor(() => dialog() === null);

      accessMode = "ok";
      view
        .find(
          (n) =>
            n.type === "button" && n.text().trim() === "Kiểm tra lại quyền",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().trim() === "Nạp CV" &&
              !n.props.disabled,
          ) !== null,
      );
      assert.equal(dialog(), null);
    } finally {
      intakeFor(session, "run-l1")?.stop();
      view.unmount();
      clearScreenMemory();
    }
  }

  // Part 2: CandidateEditorDialog stays mounted with draft on accessFailed (503), offers retry, and hides CV-check error while access is unknown.
  {
    const allPolicyPins = [
      "source",
      "consent",
      "retention",
      "erasure",
      "resource",
    ].map((kind) => ({
      id: `pol-${kind}`,
      kind,
      version: "v1",
      owner_role: "agency-admin",
      expires_at: "2099-01-01T00:00:00+07:00",
    }));
    const base = makeAuditCandidate({
      id: "cand-l1-edit",
      display_name: "Ứng viên Ban Đầu",
      policy_pins: allPolicyPins,
    });
    let accessMode = "ok";
    const env = makeAuditCandidateEnv({
      name: "l1-editor-503",
      permissions: ["candidate.read", "candidate.write"],
      records: new Map([[base.id, base]]),
      onAccess: async (identity) => {
        if (accessMode === "503") {
          return {
            response: { ok: false, status: 503 },
            error: {
              code: "SERVICE_UNAVAILABLE",
              message: "Dịch vụ quyền tạm bận.",
            },
          };
        }
        if (accessMode === "403") {
          return {
            response: { ok: false, status: 403 },
            error: {
              code: "PERMISSION_DENIED",
              message: "Không có quyền truy cập.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            identity,
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      },
    });

    clearScreenMemory();
    const view = mount(
      ({ blocked }) =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: base.id,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked,
          }),
        ),
      { blocked: false },
    );
    const dialog = () => view.find((n) => n.props.role === "dialog");
    const nameInput = () =>
      findInNode(
        dialog(),
        (n) => n.type === "input" && n.props["aria-label"] === "Họ và tên",
      );
    const saveBtn = () =>
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Lưu ứng viên",
      );
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Sửa hồ sơ") &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text().includes("Sửa hồ sơ"))
        .props.onClick();
      await view.flush();

      nameInput().props.onChange({ target: { value: "Ứng viên Nháp Giữ" } });
      await view.flush();

      accessMode = "503";
      view.rerender({ blocked: true });
      await view.flush();
      view.rerender({ blocked: false });
      await view.flush();

      await view.waitFor(() =>
        (dialog()?.text() ?? "").includes("Chưa kiểm tra được quyền hiện tại"),
      );
      assert.equal(nameInput()?.props.value, "Ứng viên Nháp Giữ");
      assert.equal(saveBtn()?.props.disabled, true);
      assert.equal(
        (dialog()?.text() ?? "").includes("Chưa kiểm tra được danh sách CV"),
        false,
      );

      accessMode = "ok";
      const retryInside = findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại quyền",
      );
      assert.ok(retryInside);
      retryInside.props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          saveBtn()?.props.disabled === false &&
          !(dialog()?.text() ?? "").includes(
            "Chưa kiểm tra được quyền hiện tại",
          ),
      );
      assert.equal(nameInput()?.props.value, "Ứng viên Nháp Giữ");

      accessMode = "403";
      view.rerender({ blocked: true });
      await view.flush();
      view.rerender({ blocked: false });
      await view.flush();
      await view.waitFor(() => dialog() === null);
    } finally {
      view.unmount();
      clearScreenMemory();
    }
  }
});

test("CandidateWorkspaceBanners shows a single access-check error (never denied) when /staff/v1/access fails transiently, and shows denied on 403", async () => {
  const { CandidateWorkspace, clearScreenMemory } = loadPeopleModules();

  let accessMode = "503";
  const env = makeAuditCandidateEnv({
    name: "l4-banner-access-failed",
    permissions: ["candidate.read"],
    records: new Map([
      ["cand-1", makeAuditCandidate({ display_name: "Ứng viên Khôi Phục" })],
    ]),
    onAccess: async (identity) => {
      if (accessMode === "503") {
        return {
          response: { ok: false, status: 503 },
          error: {
            code: "SERVICE_UNAVAILABLE",
            message: "Dịch vụ tạm bận.",
          },
        };
      }
      if (accessMode === "403") {
        return {
          response: { ok: false, status: 403 },
          error: {
            code: "PERMISSION_DENIED",
            message: "Không có quyền xem.",
          },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: { identity, permissions: ["candidate.read"] },
      };
    },
  });

  clearScreenMemory();
  const view = mount(
    ({ blocked }) =>
      h(
        PdfUploads,
        { session: env.session, progressIntervalMs: 1000 },
        h(CandidateWorkspace, {
          session: env.session,
          client: env.client,
          access: env.access,
          selectedId: null,
          onSelect: () => {},
          onOpenPositions: () => {},
          blocked,
        }),
      ),
    { blocked: false },
  );
  try {
    await view.waitFor(() =>
      view.text().includes("Chưa kiểm tra được quyền hiện tại"),
    );
    assert.equal(
      view.text().includes("Chưa có quyền xem hồ sơ ứng viên"),
      false,
    );
    assert.equal(
      view.findAll((n) => n.props.role === "alert").length,
      1,
      "accessFailed must render one unified alert notice without a contradictory denied notice",
    );
    assert.ok(
      view
        .text()
        .includes("Chưa nhận được kết quả. Kiểm tra kết nối rồi thử lại."),
    );

    // Retry with 200 -> recovers cleanly to list.
    accessMode = "ok";
    view
      .find(
        (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại quyền",
      )
      .props.onClick();
    await view.flush();
    await view.waitFor(() => view.text().includes("Ứng viên Khôi Phục"));
    assert.equal(
      view.text().includes("Chưa kiểm tra được quyền hiện tại"),
      false,
    );

    // Genuine 403 still reports denied.
    accessMode = "403";
    view.rerender({ blocked: true });
    await view.flush();
    view.rerender({ blocked: false });
    await view.flush();
    await view.waitFor(() =>
      view.text().includes("Chưa có quyền xem hồ sơ ứng viên"),
    );
    assert.equal(
      view.text().includes("Chưa kiểm tra được quyền hiện tại"),
      false,
    );
  } finally {
    view.unmount();
    clearScreenMemory();
  }
});

test("Positions screen Tiếp tục thao tác navigates to #companies or #companies/<id> for every unresolved company command without listing companies on #positions", async () => {
  const { CompanyWorkspace, companyCommands, clearScreenMemory } =
    loadPeopleModules();
  const { PositionsSection } = loadTsxModule(
    "apps/desktop/src/shell-workspace-routes.tsx",
  );
  const { CompanyArea } = loadTsxModule("apps/desktop/src/companies/index.tsx");
  const { newCompanyCommand } = loadTsxModule(
    "apps/desktop/src/companies/commands.ts",
  );
  const { draftOf } = loadTsxModule("apps/desktop/src/companies/form.tsx");

  const comp1 = makeAuditCompany({ id: "comp-1", name: "Công ty Một" });
  const comp2 = makeAuditCompany({ id: "comp-2", name: "Công ty Hai" });
  const companies = new Map([
    [comp1.id, comp1],
    [comp2.id, comp2],
  ]);
  const permissions = ["company.read", "company.write", "position.read"];
  const listCalls = [];
  let ownerCalls = 0;
  const postCalls = [];

  let session;
  session = makeSessionDouble("l2-positions-resume", {
    GET: async (apiPath, options) => {
      if (apiPath === "/staff/v1/access") {
        return {
          response: { ok: true, status: 200 },
          data: { identity: session.identity(), permissions },
        };
      }
      if (apiPath === "/staff/v1/company-owners") {
        ownerCalls += 1;
        return {
          response: { ok: true, status: 200 },
          data: { items: [], next_after: null },
        };
      }
      if (apiPath === "/staff/v1/companies") {
        listCalls.push(options?.params?.query ?? {});
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [...companies.values()],
            next_after: null,
            constraints: AUDIT_COMPANY_CONSTRAINTS,
          },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}") {
        const id = options?.params?.path?.company_id;
        const found = companies.get(id);
        return found
          ? { response: { ok: true, status: 200 }, data: found }
          : { response: { ok: false, status: 404 }, error: {} };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/positions") {
        return {
          response: { ok: true, status: 200 },
          data: {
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
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
    POST: async (apiPath, options) => {
      const key = options?.params?.header?.["Idempotency-Key"] ?? null;
      postCalls.push({ apiPath, key, body: structuredClone(options?.body) });
      if (apiPath === "/staff/v1/companies") {
        const created = makeAuditCompany({
          id: "comp-created",
          name: options.body.name,
        });
        companies.set(created.id, created);
        return {
          response: { ok: true, status: 201 },
          data: {
            company: created,
            duplicate_suggestions: [],
            replayed: false,
          },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}") {
        const id = options.params.path.company_id;
        const updated = {
          ...companies.get(id),
          name: options.body.name,
          revision: companies.get(id).revision + 1,
        };
        companies.set(id, updated);
        return {
          response: { ok: true, status: 200 },
          data: {
            company: updated,
            duplicate_suggestions: [],
            replayed: false,
          },
        };
      }
      if (apiPath === "/staff/v1/companies/{company_id}/archive") {
        const id = options.params.path.company_id;
        const archived = {
          ...companies.get(id),
          revision: companies.get(id).revision + 1,
          archived_at: "2026-12-26T09:00:00Z",
        };
        companies.set(id, archived);
        return {
          response: { ok: true, status: 200 },
          data: {
            company: archived,
            duplicate_suggestions: [],
            replayed: false,
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const snapshot = Object.freeze({
    state: "active",
    message: "",
    pending: false,
    identity: session.identity(),
  });
  const desktopAccess = {
    configuration: PEOPLE_TEST_CONFIG,
    session,
    snapshot: () => snapshot,
    subscribe: () => () => {},
    initialize: async () => {},
    logout: async () => {},
    recheck: async () => true,
  };
  const activeShellAccess = {
    authority: null,
    state: "ready",
    value: { identity: session.identity(), permissions },
    errorMessage: "",
  };

  async function runCase({ name, command, expectedTargetId, expectedSuccess }) {
    listCalls.length = 0;
    ownerCalls = 0;
    postCalls.length = 0;
    companyCommands(session).clear();
    companyCommands(session).set(command.target, command);

    let currentRoute = { page: "positions", companyId: "comp-1" };
    function RouteHost() {
      const [route, setRoute] = HarnessReact.useState(currentRoute);
      currentRoute = route;
      const onSelectCompany = (id) => {
        setRoute((prev) => ({ page: prev.page, companyId: id }));
      };
      const onOpenCompanyRoute = (id) => {
        setRoute({ page: "companies", companyId: id });
      };
      return route.page === "positions"
        ? h(PositionsSection, {
            access: desktopAccess,
            activeShellAccess,
            blocked: false,
            companyId: route.companyId,
            positionRequest: null,
            onPositionRequestTaken: () => {},
            onSelectCompany,
            onOpenCompanyRoute,
            onOpenPosition: () => {},
            onAccessRecheck: async () => true,
          })
        : h(CompanyArea, {
            access: desktopAccess,
            showIdentity: false,
            selectedId: route.companyId,
            onSelect: onSelectCompany,
            onOpenPosition: () => {},
          });
    }

    clearScreenMemory();
    const view = mount(RouteHost, {});
    const resumeBtn = () =>
      view.find(
        (n) => n.type === "button" && n.text().trim() === "Tiếp tục thao tác",
      );
    try {
      await view.waitFor(
        () =>
          resumeBtn() !== null &&
          view.find(
            (n) =>
              n.props.role === "region" &&
              n.props["aria-label"] === "Vị trí và tiêu chí đánh giá",
          ) !== null,
      );
      assert.equal(
        listCalls.length,
        0,
        `${name}: no company list on positions`,
      );
      assert.equal(ownerCalls, 0, `${name}: no owners fetch on positions`);
      assert.equal(
        resumeBtn()?.props["aria-disabled"],
        undefined,
        `${name}: button must be enabled on positions`,
      );

      resumeBtn().props.onClick({ preventDefault() {} });
      await view.flush();

      await view.waitFor(
        () =>
          currentRoute.page === "companies" &&
          currentRoute.companyId === expectedTargetId &&
          resumeBtn() !== null &&
          resumeBtn()?.props["aria-disabled"] === undefined,
      );

      resumeBtn().props.onClick({ preventDefault() {} });
      await view.flush();
      await view.waitFor(
        () => view.text().includes(expectedSuccess) && resumeBtn() === null,
      );
      assert.equal(postCalls.length, 1, `${name}: confirms once`);
      assert.equal(postCalls[0].key, command.key, `${name}: keeps key`);
    } finally {
      companyCommands(session).clear();
      view.unmount();
      clearScreenMemory();
    }
  }

  await runCase({
    name: "create (id: null)",
    command: newCompanyCommand(session, "create", null, {
      ...draftOf(null),
      name: "Công ty Tạo Dở",
    }),
    expectedTargetId: null,
    expectedSuccess: "Đã tạo công ty.",
  });
  await runCase({
    name: "edit same company (comp-1)",
    command: newCompanyCommand(session, "edit", comp1, {
      ...draftOf(comp1),
      name: "Công ty Một Đã Sửa",
    }),
    expectedTargetId: "comp-1",
    expectedSuccess: "Đã cập nhật công ty.",
  });
  await runCase({
    name: "archive other company (comp-2)",
    command: newCompanyCommand(session, "archive", comp2, draftOf(comp2)),
    expectedTargetId: "comp-2",
    expectedSuccess: "Đã lưu trữ công ty.",
  });
});

test("CandidateWorkspace and CompanyWorkspace reconcile selected rows when page load fails (page === null) instead of leaking stale labels", async () => {
  const {
    CandidateWorkspace,
    CandidateRequestError,
    CompanyWorkspace,
    clearScreenMemory,
  } = loadPeopleModules();

  // Part A: CandidateWorkspace masks expired candidate before opening DeleteCandidatesDialog.
  {
    const candId = "00000001-0000-4000-8000-000000000001";
    const candA = makeAuditCandidate({
      id: candId,
      display_name: "Nguyễn Văn A",
      revision: 1,
    });
    const candAExpired = makeAuditCandidate({
      id: candId,
      display_name: null,
      email: null,
      phone: null,
      consent_status: "expired",
      revision: 1,
    });
    const candB = makeAuditCandidate({
      id: "00000002-0000-4000-8000-000000000002",
      display_name: "Trần Thị B",
      revision: 1,
    });
    const candC = makeAuditCandidate({
      id: "00000003-0000-4000-8000-000000000003",
      display_name: "Lê Văn C",
      revision: 1,
    });
    let expired = false;
    let failList = false;
    const env = makeAuditCandidateEnv({
      name: "l3-cand-null-page",
      permissions: ["candidate.read", "candidate.write", "staff.manage"],
      onList: async (after, limit) => {
        if (failList) {
          throw new CandidateRequestError(503, {
            code: "CANDIDATE_SERVICE_UNAVAILABLE",
            message: "Dịch vụ tạm thời gián đoạn.",
            field: null,
            action: "retry_same_command",
            errors: [],
          });
        }
        const currentA = expired ? candAExpired : candA;
        if (limit !== undefined) {
          return {
            items: [currentA, candB, candC],
            next_after: null,
            limit,
            constraints: env.metadata.constraints,
          };
        }
        if (after === "cur-2") {
          return {
            items: [candC],
            next_after: null,
            limit: 20,
            constraints: env.metadata.constraints,
          };
        }
        return {
          items: [currentA, candB],
          next_after: "cur-2",
          limit: 20,
          constraints: env.metadata.constraints,
        };
      },
    });

    clearScreenMemory();
    const view = mount(
      () =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: null,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked: false,
          }),
        ),
      {},
    );
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.props.role === "checkbox" &&
              n.props["aria-label"] === "Chọn Nguyễn Văn A",
          ) !== null,
      );
      view
        .find(
          (n) =>
            n.props.role === "checkbox" &&
            n.props["aria-label"] === "Chọn Nguyễn Văn A",
        )
        .props.onClick();
      await view.flush();

      expired = true;
      failList = true;
      view
        .find((n) => n.type === "button" && n.text().trim() === "Trang tiếp")
        .props.onClick();
      await view.flush();
      await view.waitFor(() =>
        view.text().includes("Dịch vụ tạm thời gián đoạn."),
      );

      // Delete while server still returns 503 -> blocks dialog, reports check error, never exposes stale name.
      view
        .find(
          (n) => n.type === "button" && n.text().trim() === "Xóa 1 ứng viên",
        )
        .props.onClick();
      await view.flush();
      await view.waitFor(() =>
        view.text().includes("Chưa kiểm tra được các mục đã chọn."),
      );
      assert.equal(
        view.find((n) => n.props.role === "dialog"),
        null,
      );
      assert.equal(view.text().includes("Nguyễn Văn A"), false);

      // Server recovers -> Retry reconciles masked label before opening DeleteCandidatesDialog.
      failList = false;
      view
        .find((n) => n.type === "button" && n.text().trim() === "Thử lại")
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () => view.find((n) => n.props.role === "dialog") !== null,
      );
      const dialogText = view.find((n) => n.props.role === "dialog").text();
      assert.ok(dialogText.includes("Hồ sơ #00000001"));
      assert.equal(dialogText.includes("Nguyễn Văn A"), false);
    } finally {
      view.unmount();
      clearScreenMemory();
    }
  }

  // Part B: CompanyWorkspace reconciles renamed company on page === null before opening DeleteCompaniesDialog.
  {
    const compA = makeAuditCompany({
      id: "comp-a",
      name: "Công ty Cũ",
      revision: 1,
    });
    const compARenamed = makeAuditCompany({
      id: "comp-a",
      name: "Công ty Đã Đổi Tên",
      revision: 2,
    });
    const compB = makeAuditCompany({
      id: "comp-b",
      name: "Công ty Hai",
      revision: 1,
    });
    const compC = makeAuditCompany({
      id: "comp-c",
      name: "Công ty Ba",
      revision: 1,
    });
    let renamed = false;
    let failList = false;
    let previewCalls = 0;
    const previewGate = makeDeferred();
    let session;
    session = makeSessionDouble("l3-comp-null-page", {
      GET: async (apiPath, options) => {
        if (apiPath === "/staff/v1/access") {
          return {
            response: { ok: true, status: 200 },
            data: {
              identity: session.identity(),
              permissions: ["company.read", "company.write", "staff.manage"],
            },
          };
        }
        if (apiPath === "/staff/v1/company-owners") {
          return {
            response: { ok: true, status: 200 },
            data: { items: [], next_after: null },
          };
        }
        if (apiPath === "/staff/v1/companies") {
          if (failList) {
            return {
              response: { ok: false, status: 503 },
              error: {
                code: "COMPANY_SERVICE_UNAVAILABLE",
                message: "Chưa tải được danh sách công ty.",
                field: null,
                action: null,
              },
            };
          }
          const currentA = renamed ? compARenamed : compA;
          const query = options?.params?.query ?? {};
          if (query.limit !== undefined) {
            return {
              response: { ok: true, status: 200 },
              data: {
                items: [currentA, compB, compC],
                next_after: null,
                constraints: AUDIT_COMPANY_CONSTRAINTS,
              },
            };
          }
          if (query.after === "cur-2") {
            return {
              response: { ok: true, status: 200 },
              data: {
                items: [compC],
                next_after: null,
                constraints: AUDIT_COMPANY_CONSTRAINTS,
              },
            };
          }
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [currentA, compB],
              next_after: "cur-2",
              constraints: AUDIT_COMPANY_CONSTRAINTS,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async (apiPath) => {
        if (apiPath === "/staff/v1/companies/delete-preview") {
          previewCalls += 1;
          await previewGate.promise;
          return {
            response: { ok: true, status: 200 },
            data: {
              companies: [
                {
                  id: compARenamed.id,
                  name: compARenamed.name,
                  revision: compARenamed.revision,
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
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    clearScreenMemory();
    const view = mount(
      () =>
        h(CompanyWorkspace, {
          session,
          access: { recheck: async () => true },
          selectedId: null,
          onSelect: () => {},
          blocked: false,
          presentation: "companies",
          onOpenPosition: () => {},
        }),
      {},
    );
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.props.role === "checkbox" &&
              n.props["aria-label"] === "Chọn Công ty Cũ",
          ) !== null,
      );
      view
        .find(
          (n) =>
            n.props.role === "checkbox" &&
            n.props["aria-label"] === "Chọn Công ty Cũ",
        )
        .props.onClick();
      await view.flush();

      renamed = true;
      failList = true;
      view
        .find((n) => n.type === "button" && n.text().trim() === "Trang tiếp")
        .props.onClick();
      await view.flush();
      await view.waitFor(() =>
        view.text().includes("Chưa tải được danh sách công ty."),
      );

      view
        .find((n) => n.type === "button" && n.text().trim() === "Xóa 1 công ty")
        .props.onClick();
      await view.flush();
      await view.waitFor(() =>
        view.text().includes("Chưa kiểm tra được các mục đã chọn."),
      );
      assert.equal(
        view.find((n) => n.props.role === "dialog"),
        null,
      );
      assert.equal(previewCalls, 0);

      failList = false;
      view
        .find((n) => n.type === "button" && n.text().trim() === "Thử lại")
        .props.onClick();
      await view.flush();
      await view.waitFor(
        () => view.find((n) => n.props.role === "dialog") !== null,
      );
      const loadingDialogText = view
        .find((n) => n.props.role === "dialog")
        .text();
      assert.ok(loadingDialogText.includes("Công ty Đã Đổi Tên"));
      assert.equal(loadingDialogText.includes("Công ty Cũ"), false);
      previewGate.resolve();
      await view.waitFor(() =>
        view.text().includes("Công ty này chưa có vị trí nào."),
      );
    } finally {
      previewGate.resolve();
      view.unmount();
      clearScreenMemory();
    }
  }
});

test("CandidateWorkspace closes open edit dialog instead of stalling on CV check when candidate is archived or consent becomes inactive", async () => {
  const { CandidateWorkspace, clearScreenMemory } = loadPeopleModules();

  const allPolicyPins = [
    "source",
    "consent",
    "retention",
    "erasure",
    "resource",
  ].map((kind) => ({
    id: `pol-${kind}`,
    kind,
    version: "v1",
    owner_role: "agency-admin",
    expires_at: "2099-01-01T00:00:00+07:00",
  }));

  // Part 1: Recovering from accessFailed (503 -> 200) closes edit dialog for archived, expired, and withdrawn candidates.
  for (const mode of [
    {
      name: "archived",
      patch: {
        revision: 2,
        archived_at: "2026-12-26T10:00:00Z",
        eligibility: {
          can_edit: false,
          can_renew: true,
          can_archive: false,
          can_restore: true,
          can_withdraw: true,
          can_request_erasure: true,
        },
      },
      expectedNotice: "Đã gỡ khỏi danh sách",
    },
    {
      name: "expired",
      patch: {
        revision: 2,
        consent_status: "expired",
        display_name: null,
        email: null,
        phone: null,
        source_kind: null,
        source_description: null,
        eligibility: {
          can_edit: false,
          can_renew: true,
          can_archive: false,
          can_restore: false,
          can_withdraw: true,
          can_request_erasure: true,
        },
      },
      expectedNotice: "Đồng ý đã hết hạn",
    },
    {
      name: "withdrawn",
      patch: {
        revision: 2,
        consent_status: "withdrawn",
        display_name: null,
        email: null,
        phone: null,
        source_kind: null,
        source_description: null,
        eligibility: {
          can_edit: false,
          can_renew: false,
          can_archive: false,
          can_restore: false,
          can_withdraw: false,
          can_request_erasure: true,
        },
      },
      expectedNotice: "Đồng ý đã được rút lại",
    },
  ]) {
    const base = makeAuditCandidate({
      id: `cand-b5-${mode.name}`,
      display_name: "Ứng viên Ban Đầu",
      policy_pins: allPolicyPins,
    });
    const records = new Map([[base.id, base]]);
    let accessMode = "ok";
    const env = makeAuditCandidateEnv({
      name: `b5-access-${mode.name}`,
      permissions: ["candidate.read", "candidate.write"],
      records,
      onAccess: async (identity) => {
        if (accessMode === "503") {
          return {
            response: { ok: false, status: 503 },
            error: {
              code: "SERVICE_UNAVAILABLE",
              message: "Dịch vụ quyền tạm bận.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            identity,
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      },
    });

    clearScreenMemory();
    const view = mount(
      ({ blocked }) =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: base.id,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked,
          }),
        ),
      { blocked: false },
    );
    const dialog = () => view.find((n) => n.props.role === "dialog");
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Sửa hồ sơ") &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text().includes("Sửa hồ sơ"))
        .props.onClick();
      await view.flush();
      assert.ok(dialog(), mode.name);

      findInNode(
        dialog(),
        (n) => n.type === "input" && n.props["aria-label"] === "Họ và tên",
      ).props.onChange({ target: { value: "Ứng viên Đang Sửa" } });
      await view.flush();

      accessMode = "503";
      view.rerender({ blocked: true });
      await view.flush();
      view.rerender({ blocked: false });
      await view.flush();
      await view.waitFor(() =>
        (dialog()?.text() ?? "").includes("Chưa kiểm tra được quyền hiện tại"),
      );

      records.set(base.id, makeAuditCandidate({ ...base, ...mode.patch }));
      accessMode = "ok";
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại quyền",
      ).props.onClick();
      await view.flush();

      await view.waitFor(
        () => dialog() === null && view.text().includes(mode.expectedNotice),
      );
      assert.equal(
        view.text().includes("Đang kiểm tra danh sách CV"),
        false,
        mode.name,
      );
    } finally {
      view.unmount();
      clearScreenMemory();
    }
  }

  // Part 2: Background focus refresh when candidate is archived also closes edit dialog cleanly.
  {
    const base = makeAuditCandidate({
      id: "cand-b5-refresh-archived",
      display_name: "Ứng viên Đang Mở Sửa",
      policy_pins: allPolicyPins,
    });
    const records = new Map([[base.id, base]]);
    const env = makeAuditCandidateEnv({
      name: "b5-refresh-archived",
      permissions: ["candidate.read", "candidate.write"],
      records,
    });

    clearScreenMemory();
    const view = mount(
      () =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: base.id,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked: false,
          }),
        ),
      {},
    );
    const dialog = () => view.find((n) => n.props.role === "dialog");
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) =>
              n.type === "button" &&
              n.text().includes("Sửa hồ sơ") &&
              !n.props.disabled,
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text().includes("Sửa hồ sơ"))
        .props.onClick();
      await view.flush();
      assert.ok(dialog());

      records.set(
        base.id,
        makeAuditCandidate({
          ...base,
          revision: 2,
          archived_at: "2026-12-26T10:00:00Z",
          eligibility: {
            can_edit: false,
            can_renew: true,
            can_archive: false,
            can_restore: true,
            can_withdraw: true,
            can_request_erasure: true,
          },
        }),
      );
      globalThis.window.dispatchEvent(new Event("focus"));
      await view.waitFor(
        () => dialog() === null && view.text().includes("Đã gỡ khỏi danh sách"),
      );
      assert.equal(view.text().includes("Đang kiểm tra danh sách CV"), false);
    } finally {
      view.unmount();
      clearScreenMemory();
    }
  }

  // Part 3: Open restore dialog on an archived candidate stays open with its draft across accessFailed recovery.
  {
    const archivedBase = makeAuditCandidate({
      id: "cand-b5-keep-restore",
      display_name: "Ứng viên Đã Lưu Trữ",
      archived_at: "2026-12-25T09:00:00Z",
      policy_pins: allPolicyPins,
      eligibility: {
        can_edit: false,
        can_renew: true,
        can_archive: false,
        can_restore: true,
        can_withdraw: true,
        can_request_erasure: true,
      },
    });
    const records = new Map([[archivedBase.id, archivedBase]]);
    let accessMode = "ok";
    const env = makeAuditCandidateEnv({
      name: "b5-keep-restore",
      permissions: ["candidate.read", "candidate.write"],
      records,
      onAccess: async (identity) => {
        if (accessMode === "503") {
          return {
            response: { ok: false, status: 503 },
            error: {
              code: "SERVICE_UNAVAILABLE",
              message: "Dịch vụ quyền tạm bận.",
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            identity,
            permissions: ["candidate.read", "candidate.write"],
          },
        };
      },
    });

    clearScreenMemory();
    const view = mount(
      ({ blocked }) =>
        h(
          PdfUploads,
          { session: env.session, progressIntervalMs: 1000 },
          h(CandidateWorkspace, {
            session: env.session,
            client: env.client,
            access: env.access,
            selectedId: archivedBase.id,
            onSelect: () => {},
            onOpenPositions: () => {},
            blocked,
          }),
        ),
      { blocked: false },
    );
    const dialog = () => view.find((n) => n.props.role === "dialog");
    const reasonInput = () =>
      findInNode(
        dialog(),
        (n) =>
          n.type === "textarea" &&
          n.props["aria-label"] === "Lý do (không bắt buộc)",
      );
    const submitRestoreBtn = () =>
      findInNode(
        dialog(),
        (n) =>
          n.type === "button" && n.text().trim() === "Đưa lại vào danh sách",
      );
    try {
      await view.waitFor(
        () =>
          view.find(
            (n) => n.type === "button" && n.text().trim() === "Thao tác khác",
          ) !== null,
      );
      view
        .find((n) => n.type === "button" && n.text().trim() === "Thao tác khác")
        .props.onClick();
      await view.flush();
      view
        .find(
          (n) =>
            n.type === "button" &&
            n.text().trim() === "Đưa lại vào danh sách" &&
            !n.props.disabled,
        )
        .props.onClick();
      await view.flush();
      assert.ok(dialog());

      reasonInput().props.onChange({ target: { value: "Khôi phục hồ sơ" } });
      await view.flush();

      accessMode = "503";
      view.rerender({ blocked: true });
      await view.flush();
      view.rerender({ blocked: false });
      await view.flush();
      await view.waitFor(() =>
        (dialog()?.text() ?? "").includes("Chưa kiểm tra được quyền hiện tại"),
      );

      accessMode = "ok";
      findInNode(
        dialog(),
        (n) => n.type === "button" && n.text().trim() === "Kiểm tra lại quyền",
      ).props.onClick();
      await view.flush();
      await view.waitFor(
        () =>
          submitRestoreBtn()?.props.disabled === false &&
          !(dialog()?.text() ?? "").includes(
            "Chưa kiểm tra được quyền hiện tại",
          ),
      );
      assert.ok(dialog());
      assert.equal(reasonInput()?.props.value, "Khôi phục hồ sơ");
    } finally {
      view.unmount();
      clearScreenMemory();
    }
  }
});
