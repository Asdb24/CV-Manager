import assert from "node:assert/strict";
import test from "node:test";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const { MemorySessionState } = loadTsxModule(
  "packages/api-client/src/session.ts",
);
const { FIRST_PAGE, firstPage, nextPage, previousPage } = loadTsxModule(
  "apps/desktop/src/cursor-pages.ts",
);
const { clearScreenMemory, rememberScreen, takeScreen, useScreenMemory } =
  loadTsxModule("apps/desktop/src/screen-memory.ts");
const { filterRows, isPendingRow, rowCounts } = loadTsxModule(
  "apps/desktop/src/reports/row-filter.ts",
);
const { blindAlias } = loadTsxModule("apps/desktop/src/applications/blind.ts");
const { reviewHash } = loadTsxModule(
  "apps/desktop/src/applications/review-route.ts",
);
const { findNextApplication, nextBoardRow, nextReportRow } = loadTsxModule(
  "apps/desktop/src/applications/review/next-application.ts",
);

function makeSession(userId, sessionId) {
  const session = new MemorySessionState({
    instanceId: "inst-lists",
    realmKey: "synthetic-lists",
    mode: "standalone",
    origin: "http://127.0.0.1:1",
    timeoutMs: 1000,
  });
  if (userId !== null) {
    session.accept(session.ticket(), {
      token: `synthetic-token-${userId}`,
      identity: {
        instance_id: "inst-lists",
        tenant_id: "tenant-1",
        user_id: userId,
        session_id: sessionId,
        login_name: `staff.${userId}`,
        role: "recruiter",
        expires_at: "2099-01-01T00:00:00Z",
      },
    });
  }
  return session;
}

test("cursor pages remember the way back", () => {
  const page2 = nextPage(FIRST_PAGE, "b");
  assert.deepEqual(page2, { after: "b", before: [null] });

  const page3 = nextPage(page2, "c");
  assert.deepEqual(page3, { after: "c", before: [null, "b"] });

  assert.deepEqual(previousPage(page3), { after: "b", before: [null] });
  assert.deepEqual(previousPage(page2), { after: null, before: [] });
  assert.equal(previousPage(FIRST_PAGE), FIRST_PAGE);

  const query = { text: "an", archived: false, after: "b", before: [null] };
  assert.deepEqual(firstPage(query), {
    text: "an",
    archived: false,
    after: null,
    before: [],
  });
});

test("screen memory belongs to one signed-in account", async () => {
  const sessionA = makeSession("user-a", "sess-a");
  const sessionB = makeSession("user-b", "sess-b");
  const signedOut = makeSession(null, null);

  clearScreenMemory();
  try {
    // Remember and take once; taking clears the slot.
    rememberScreen(sessionA, "k", { x: 1 });
    assert.deepEqual(takeScreen(sessionA, "k"), { x: 1 });
    assert.equal(takeScreen(sessionA, "k"), null);

    // Another signed-in account cannot see A's remembered value and clears the store.
    rememberScreen(sessionA, "k", { x: 2 });
    assert.equal(takeScreen(sessionB, "k"), null);
    assert.equal(takeScreen(sessionA, "k"), null);

    // Explicit clear drops every remembered entry.
    rememberScreen(sessionA, "k", { x: 3 });
    clearScreenMemory();
    assert.equal(takeScreen(sessionA, "k"), null);

    // Signing out clears remembered entries automatically.
    rememberScreen(sessionA, "k", { x: 4 });
    sessionA.clear();
    const sessionARelogin = makeSession("user-a", "sess-a");
    assert.equal(takeScreen(sessionARelogin, "k"), null);

    // A session without an identity returns null and never throws.
    assert.doesNotThrow(() => {
      rememberScreen(signedOut, "k", { x: 5 });
    });
    assert.equal(takeScreen(signedOut, "k"), null);

    // useScreenMemory initializes synchronously on remount and resets when account changes.
    const seenInitials = [];
    function MemoryProbe({ session, initial }) {
      const [value, setValue] = useScreenMemory(session, "probe.key", initial);
      seenInitials.push(value);
      return HarnessReact.createElement(
        "button",
        {
          type: "button",
          onClick: () => {
            setValue({ filter: "scored", term: "an" });
          },
        },
        `${value.filter}:${value.term}`,
      );
    }

    const activeA = makeSession("user-a", "sess-a2");
    const view1 = mount(MemoryProbe, {
      session: activeA,
      initial: { filter: "pending", term: "" },
    });
    try {
      view1.find((n) => n.type === "button").props.onClick();
      await view1.flush();
      assert.equal(view1.text(), "scored:an");
    } finally {
      view1.unmount();
    }

    seenInitials.length = 0;
    const view2 = mount(MemoryProbe, {
      session: activeA,
      initial: { filter: "pending", term: "" },
    });
    try {
      // First render already has the remembered filter, avoiding an empty-filter fetch.
      assert.deepEqual(seenInitials[0], { filter: "scored", term: "an" });
      assert.equal(view2.text(), "scored:an");

      // Re-rendering the mounted component with account B resets it to initial with nothing of A's.
      seenInitials.length = 0;
      view2.rerender({
        session: sessionB,
        initial: { filter: "pending", term: "" },
      });
      await view2.flush();
      assert.deepEqual(seenInitials.at(-1), { filter: "pending", term: "" });
      assert.equal(view2.text(), "pending:");
      assert.equal(view2.text().includes("an"), false);
      assert.equal(takeScreen(activeA, "probe.key"), null);
    } finally {
      view2.unmount();
    }
    activeA.clear();
  } finally {
    clearScreenMemory();
    sessionA.clear();
    sessionB.clear();
  }
});

test("useScreenMemory does not store untouched defaults and remembers explicit returns to default", async () => {
  const session = makeSession("user-default", "sess-default");
  clearScreenMemory();
  try {
    function FilterProbe({ initial }) {
      const [value, setValue] = useScreenMemory(session, "shared.key", initial);
      return HarnessReact.createElement(
        "div",
        null,
        HarnessReact.createElement("span", null, value),
        HarnessReact.createElement(
          "button",
          {
            type: "button",
            onClick: () => {
              setValue("all");
            },
          },
          "set-all",
        ),
        HarnessReact.createElement(
          "button",
          {
            type: "button",
            onClick: () => {
              setValue("scored");
            },
          },
          "set-scored",
        ),
      );
    }

    const view1 = mount(FilterProbe, { initial: "scored" });
    try {
      await view1.flush();
      assert.equal(view1.find((n) => n.type === "span")?.text(), "scored");
    } finally {
      view1.unmount();
    }

    // Untouched default "scored" was not stored, so remounting with initial "all" opens at "all".
    const view2 = mount(FilterProbe, { initial: "all" });
    try {
      assert.equal(view2.find((n) => n.type === "span")?.text(), "all");
      view2
        .find((n) => n.type === "button" && n.text() === "set-all")
        .props.onClick();
      await view2.flush();
      view2
        .find((n) => n.type === "button" && n.text() === "set-scored")
        .props.onClick();
      await view2.flush();
    } finally {
      view2.unmount();
    }

    // Returning to "scored" through the setter is remembered across remounts.
    const view3 = mount(FilterProbe, { initial: "all" });
    try {
      assert.equal(view3.find((n) => n.type === "span")?.text(), "scored");
    } finally {
      view3.unmount();
    }
  } finally {
    clearScreenMemory();
    session.clear();
  }
});

test("ReviewStart locked notice clears remembered candidate search while the general list button keeps it", async () => {
  const { ReviewStart } = loadTsxModule(
    "apps/desktop/src/unavailable-views.tsx",
  );
  const { CANDIDATES_QUERY_MEMORY_KEY, CANDIDATES_SEARCH_MEMORY_KEY } =
    loadTsxModule("apps/desktop/src/candidates/list-memory.ts");
  const session = makeSession("user-locked", "sess-locked");
  session.client = () => ({
    GET: async (apiPath) => {
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            items: [],
          },
        };
      }
      if (apiPath === "/staff/v1/reports/summary") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            filter: {
              company_id: null,
              company_name: null,
              position_id: null,
              position_title: null,
            },
            applications: 0,
            locked_by_consent: 4,
            stages: {
              received: 0,
              evaluating: 0,
              interview: 0,
              hired: 0,
              not_continuing: 0,
            },
            assessments: {
              scored: 0,
              total_unknown: 0,
              not_assessed: 0,
              ai_assisted: 0,
            },
            recommendations: { tot: 0, xem_xet: 0, loai: 0, pending: 0 },
            mandatory: { passed: 0, failed: 0, unknown: 0, not_required: 0 },
            ai_jobs: {
              none: 0,
              queued: 0,
              running: 0,
              completed: 0,
              failed: 0,
            },
            rubric_versions: [],
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    },
  });

  const savedQuery = {
    after: "cursor-2",
    before: [null],
    text: "Nguyễn",
    archived: false,
  };
  let opened = 0;
  clearScreenMemory();
  rememberScreen(session, CANDIDATES_SEARCH_MEMORY_KEY, "Nguyễn");
  rememberScreen(session, CANDIDATES_QUERY_MEMORY_KEY, savedQuery);

  const view = mount(ReviewStart, {
    session,
    openCandidates: () => {
      opened += 1;
    },
    openPositions: () => {},
  });
  try {
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Mở Ứng viên",
        ) !== null,
    );

    const generalBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Mở danh sách ứng viên",
    );
    assert.ok(generalBtn);
    generalBtn.props.onClick();
    await view.flush();
    assert.equal(opened, 1);
    assert.equal(takeScreen(session, CANDIDATES_SEARCH_MEMORY_KEY), "Nguyễn");
    assert.deepEqual(
      takeScreen(session, CANDIDATES_QUERY_MEMORY_KEY),
      savedQuery,
    );

    rememberScreen(session, CANDIDATES_SEARCH_MEMORY_KEY, "Nguyễn");
    rememberScreen(session, CANDIDATES_QUERY_MEMORY_KEY, savedQuery);
    view
      .find((n) => n.type === "button" && n.text().trim() === "Mở Ứng viên")
      .props.onClick();
    await view.flush();
    assert.equal(opened, 2);
    assert.equal(takeScreen(session, CANDIDATES_SEARCH_MEMORY_KEY), "");
    assert.deepEqual(takeScreen(session, CANDIDATES_QUERY_MEMORY_KEY), {
      after: null,
      before: [],
      text: "",
      archived: false,
    });
  } finally {
    view.unmount();
    clearScreenMemory();
    session.clear();
  }
});

test("rows filter by state and by the name on screen", () => {
  const row = (id, name, assessment) => ({
    application_id: id,
    application_revision: 1,
    candidate_id: `cand-${id}`,
    candidate_name: name,
    company_id: "comp-1",
    company_name: "Công ty Mẫu",
    position_id: "pos-1",
    position_title: "Kỹ sư Backend",
    stage: "evaluating",
    stage_label: "Đang đánh giá",
    rubric_version: 1,
    score_group: assessment?.total != null ? "scored" : "insufficient",
    ai_job_state: null,
    assessment,
  });

  const an = row("app-an", "Nguyễn An", null);
  const binh = row("app-binh", "Trần Bình", {
    revision: 1,
    total: "3.40",
    exact_total: "3.40",
    recommendation: "xem_xet",
    mandatory: "pass",
    rubric_version: 1,
    assessed_at: "2026-12-10T09:00:00Z",
    ai_assisted: false,
  });
  const en = row("app-en", "Lê Én", {
    revision: 1,
    total: null,
    exact_total: null,
    recommendation: "pending",
    mandatory: "unknown",
    rubric_version: 1,
    assessed_at: "2026-12-10T09:30:00Z",
    ai_assisted: false,
  });
  const rows = [an, binh, en];

  assert.equal(isPendingRow(an), true);
  assert.equal(isPendingRow(binh), false);
  assert.equal(isPendingRow(en), true);

  assert.deepEqual(rowCounts(rows), { pending: 2, scored: 1, all: 3 });

  const realName = (item) => item.candidate_name ?? "";
  assert.deepEqual(filterRows(rows, "all", "le en", realName), [en]);
  assert.deepEqual(filterRows(rows, "pending", "", realName), [an, en]);
  assert.deepEqual(filterRows(rows, "scored", "", realName), [binh]);

  // Under blind scoring, searching by real name never matches the alias.
  const aliasName = (item) => blindAlias(item.application_id);
  assert.deepEqual(filterRows(rows, "all", "Bình", aliasName), []);
  assert.deepEqual(
    filterRows(
      rows,
      "all",
      blindAlias(binh.application_id).slice(-4),
      aliasName,
    ),
    [binh],
  );
});

test("the next application is the first one still waiting", () => {
  const boardRow = (id, name, overrides = {}) => ({
    application_id: id,
    candidate_id: `cand-${id}`,
    candidate_name: name,
    added_at: `2026-12-10T08:0${id.slice(-1)}:00Z`,
    stage: "received",
    integrity: null,
    rubric_version: 2,
    rubric_matches_run: true,
    document: {
      upload: "ready",
      document_id: `doc-${id}`,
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
    ...overrides,
  });

  const rows = [
    boardRow("app-1", "Hiện tại", {
      ai_estimate: { total: "4.80", exact_total: "4.80" },
    }),
    boardRow("app-2", "Đã chấm rồi", {
      confirmed: { total: "4.50", exact_total: "4.50" },
    }),
    boardRow("app-3", "Đã chấm phiên bản khác", {
      confirmed_elsewhere: {
        rubric_version: 1,
        assessed_at: "2026-12-09T09:00:00Z",
      },
      ai_estimate: { total: "4.60", exact_total: "4.60" },
    }),
    boardRow("app-4", null, {
      ai_estimate: { total: "4.40", exact_total: "4.40" },
    }),
    boardRow("app-no-rubric", "Chưa gắn bộ tiêu chí", {
      rubric_version: null,
      ai_estimate: { total: "4.30", exact_total: "4.30" },
    }),
    boardRow("app-hired", "Đã tuyển", {
      stage: "hired",
      ai_estimate: { total: "4.20", exact_total: "4.20" },
    }),
    boardRow("app-stopped", "Dừng tuyển", {
      stage: "not_continuing",
      ai_estimate: { total: "4.10", exact_total: "4.10" },
    }),
    boardRow("app-5", "Trần Bình", {
      ai_estimate: { total: "3.90", exact_total: "3.90" },
    }),
  ];

  assert.deepEqual(nextBoardRow(rows, "app-1"), {
    applicationId: "app-5",
    candidateName: "Trần Bình",
  });
  assert.equal(nextBoardRow(rows.slice(0, 7), "app-1"), null);

  const reportRow = (id, name, assessment, overrides = {}) => ({
    application_id: id,
    candidate_name: name,
    assessment,
    rubric_version: 2,
    stage: "received",
    ...overrides,
  });
  const reportRows = [
    reportRow("r-1", "Hiện tại", null),
    reportRow("r-2", "Đã chấm nhưng tổng null", { total: null }),
    reportRow("r-3", null, null),
    reportRow("r-no-rubric", "Chưa gắn bộ tiêu chí", null, {
      rubric_version: null,
    }),
    reportRow("r-hired", "Đã tuyển", null, { stage: "hired" }),
    reportRow("r-stopped", "Dừng tuyển", null, { stage: "not_continuing" }),
    reportRow("r-4", "Phạm Lan", null),
  ];
  assert.deepEqual(nextReportRow(reportRows, "r-1"), {
    applicationId: "r-4",
    candidateName: "Phạm Lan",
  });
  assert.equal(nextReportRow(reportRows.slice(0, 6), "r-1"), null);

  assert.equal(reviewHash("a b", "r/1"), "review/a%20b/r%2F1");
  assert.equal(reviewHash("a b", null), "review/a%20b");
  assert.equal(reviewHash("a b"), "review/a%20b");
});

test("findNextApplication starts at BEFORE_ROWS_WITHOUT_TOTAL and stops on the first matching page", async () => {
  const { BEFORE_ROWS_WITHOUT_TOTAL } = loadTsxModule(
    "packages/api-client/src/report.ts",
  );
  const makeRow = (id, name, overrides = {}) => ({
    application_id: id,
    candidate_name: name,
    assessment: null,
    rubric_version: 2,
    stage: "received",
    ...overrides,
  });
  const cursor2 = {
    id: "00000000-0000-0000-0000-000000000010",
    total: null,
  };
  const cursor3 = {
    id: "00000000-0000-0000-0000-000000000020",
    total: null,
  };

  const queries = [];
  const session = makeSession("u-next", "s-next");
  session.client = () => ({
    GET: async (apiPath, options) => {
      assert.equal(apiPath, "/staff/v1/reports/applications");
      const query = options.params.query;
      queries.push(query);
      if (queries.length === 1) {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              makeRow("app-current", "Hiện tại"),
              makeRow("app-assessed", "Đã chấm", {
                assessment: { total: null },
              }),
              makeRow("app-no-rubric", "Chưa có bộ tiêu chí", {
                rubric_version: null,
              }),
              makeRow("app-hired", "Đã tuyển", { stage: "hired" }),
            ],
            next_after: cursor2,
          },
        };
      }
      if (queries.length === 2) {
        return {
          response: { ok: true, status: 200 },
          data: {
            items: [
              makeRow("app-stopped", "Dừng tuyển", {
                stage: "not_continuing",
              }),
              makeRow("app-match", "Phạm Lan"),
            ],
            next_after: cursor3,
          },
        };
      }
      throw new Error("must not request a page after finding a match");
    },
  });

  const found = await findNextApplication(
    session,
    { applicationId: "app-current", positionId: "pos-1" },
    null,
    new AbortController().signal,
  );
  assert.deepEqual(found, {
    applicationId: "app-match",
    candidateName: "Phạm Lan",
  });
  assert.equal(queries.length, 2);
  assert.equal(queries[0].position_id, "pos-1");
  assert.equal(queries[0].after_id, BEFORE_ROWS_WITHOUT_TOTAL.id);
  assert.equal(queries[0].after_total, undefined);
  assert.equal(queries[1].after_id, cursor2.id);

  const emptyQueries = [];
  session.client = () => ({
    GET: async (_apiPath, options) => {
      emptyQueries.push(options.params.query);
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [makeRow("app-current", "Hiện tại")],
          next_after: emptyQueries.length === 1 ? cursor2 : null,
        },
      };
    },
  });
  const none = await findNextApplication(
    session,
    { applicationId: "app-current", positionId: "pos-1" },
    null,
    new AbortController().signal,
  );
  assert.equal(none, null);
  assert.equal(emptyQueries.length, 2);
});
