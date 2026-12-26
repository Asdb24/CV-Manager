// OverviewDesk states: ready with metrics & charts, loading, error + retry, 403 forbidden,
// Unknown never coerced to 0, AI disclaimer, and blind-scoring candidate name masking.
import assert from "node:assert/strict";
import test from "node:test";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

const { OverviewDesk } = loadTsxModule("apps/desktop/src/overview.tsx");
const pendingQueueModule = loadTsxModule(
  "apps/desktop/src/overview/pending-queue.tsx",
);
const { reviewHash } = loadTsxModule(
  "apps/desktop/src/applications/review-route.ts",
);
const { clearScreenMemory, rememberScreen, takeScreen } = loadTsxModule(
  "apps/desktop/src/screen-memory.ts",
);
const { REVIEW_LIST_MEMORY_KEY } = loadTsxModule(
  "apps/desktop/src/unavailable-views.tsx",
);
const { blindAlias, setBlindScoring } = loadTsxModule(
  "apps/desktop/src/applications/blind.ts",
);
const { staffAuthorityKey } = loadTsxModule(
  "packages/api-client/src/company.ts",
);
const { createQuickCreateCheckpoint } = loadTsxModule(
  "apps/desktop/src/positions/quick-create-validation.ts",
);
const {
  OVERVIEW_QUICK_CREATE_SCOPE,
  keepQuickPositionFailure,
  keepQuickPositionProgress,
  trackQuickPositionRun,
} = loadTsxModule("apps/desktop/src/positions/workspace-store.ts");

function sampleSummary(overrides = {}) {
  return {
    as_of: "2026-12-22T02:00:00Z",
    filter: {
      company_id: null,
      company_name: null,
      position_id: null,
      position_title: null,
    },
    applications: 12,
    locked_by_consent: 0,
    rubric_versions: [1],
    stages: {
      received: 3,
      evaluating: 4,
      interview: 2,
      hired: 2,
      not_continuing: 1,
    },
    assessments: {
      scored: 8,
      not_assessed: 4,
      total_unknown: 3,
      ai_assisted: 5,
    },
    recommendations: {
      tot: 3,
      xem_xet: 2,
      pending: 2,
      loai: 1,
    },
    mandatory: {
      pass: 6,
      fail: 1,
      unknown: 1,
      not_required: 0,
    },
    ai_jobs: {
      completed: 7,
      queued: 1,
      running: 1,
      none: 2,
      failed: 1,
    },
    ...overrides,
  };
}

function sampleRows() {
  return [
    {
      application_id: "app-scored-1",
      application_revision: 2,
      candidate_id: "cand-1",
      candidate_name: "Phạm Minh Khoa",
      company_id: "comp-1",
      company_name: "Công ty An Bình",
      position_id: "pos-1",
      position_title: "Kỹ sư hệ thống",
      stage: "interview",
      stage_label: "Phỏng vấn",
      rubric_version: 2,
      score_group: "scored",
      ai_job_state: "completed",
      assessment: {
        revision: 1,
        rubric_version: 2,
        total: "4.25",
        exact_total: "4.25",
        recommendation: "tot",
        mandatory: "pass",
        ai_assisted: true,
        assessed_at: "2026-12-22T01:00:00Z",
      },
    },
    {
      application_id: "app-unknown-2",
      application_revision: 1,
      candidate_id: "cand-2",
      candidate_name: "Lê Thu Hương",
      company_id: "comp-1",
      company_name: "Công ty An Bình",
      position_id: "pos-1",
      position_title: "Kỹ sư hệ thống",
      stage: "evaluating",
      stage_label: "Đang đánh giá",
      rubric_version: 2,
      score_group: "insufficient",
      ai_job_state: "completed",
      assessment: {
        revision: 1,
        rubric_version: 2,
        total: null,
        exact_total: null,
        recommendation: "pending",
        mandatory: "unknown",
        ai_assisted: false,
        assessed_at: "2026-12-22T01:30:00Z",
      },
    },
    {
      application_id: "app-pending-3",
      application_revision: 1,
      candidate_id: "cand-3",
      candidate_name: "Nguyễn Thị Minh Thư",
      company_id: "comp-2",
      company_name: "Công ty Minh Quang",
      position_id: "pos-2",
      position_title: "Chuyên viên phân tích",
      stage: "received",
      stage_label: "Đã nhận",
      rubric_version: 1,
      score_group: "insufficient",
      ai_job_state: null,
      assessment: null,
    },
  ];
}

function fakeSession(handler) {
  return {
    identity: () => ({
      instance_id: "00000000-0000-4000-8000-000000000001",
      tenant_id: "00000000-0000-4000-8000-000000000002",
      user_id: "00000000-0000-4000-8000-000000000003",
      session_id: "sess-overview",
      role: "recruiter",
      login_name: "nv.overview",
    }),
    context: {
      realmKey: "synthetic-overview",
      mode: "standalone",
      origin: "http://127.0.0.1:1",
      instanceId: "00000000-0000-4000-8000-000000000001",
    },
    ticket: () => ({ generation: 1 }),
    isCurrent: () => true,
    subscribe: () => () => {},
    client: () => ({
      GET: (apiPath, options) => handler(apiPath, options),
    }),
  };
}

test("OverviewDesk loading state shows status indicators while keeping workflow guide visible", () => {
  setBlindScoring(false);
  const pendingSession = fakeSession(
    () =>
      new Promise(() => {
        /* stays pending during loading assertion */
      }),
  );

  const view = mount(OverviewDesk, {
    session: pendingSession,
    navigate: () => {},
    openReview: () => {},
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    const text = view.text();
    assert.match(text, /Bắt đầu từ đây/u);
    assert.match(text, /Đang đọc số liệu hồ sơ…/u);
    assert.match(text, /Đang tải danh sách hồ sơ…/u);
    assert.ok(view.find((n) => n.props.role === "status"));
  } finally {
    view.unmount();
  }
});

test("OverviewDesk error state shows alerts and retry re-fetches cleanly", async () => {
  setBlindScoring(false);
  let fail = true;
  let summaryAttempts = 0;
  let rowsAttempts = 0;

  const session = fakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/reports/summary") {
      summaryAttempts += 1;
      if (fail) {
        return {
          response: { ok: false, status: 503 },
          error: {
            code: "REPORT_UNAVAILABLE",
            message: "Dịch vụ báo cáo tạm thời gián đoạn.",
          },
        };
      }
      return { response: { ok: true, status: 200 }, data: sampleSummary() };
    }
    if (apiPath === "/staff/v1/reports/applications") {
      rowsAttempts += 1;
      if (fail) {
        return {
          response: { ok: false, status: 503 },
          error: {
            code: "REPORT_UNAVAILABLE",
            message: "Chưa tải được danh sách hồ sơ.",
          },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: {
          as_of: "2026-12-22T02:00:00Z",
          sort: "total_desc",
          limit: 25,
          next_after: null,
          constraints: { page_size: 25, max_page_size: 100 },
          items: sampleRows(),
        },
      };
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });

  const view = mount(OverviewDesk, {
    session,
    navigate: () => {},
    openReview: () => {},
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    await view.waitFor(() =>
      view.text().includes("Dịch vụ báo cáo tạm thời gián đoạn."),
    );
    assert.ok(view.find((n) => n.props.role === "alert"));

    fail = false;
    const retryBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Thử lại"),
    );
    assert.ok(retryBtn);
    retryBtn.props.onClick();

    await view.waitFor(() => view.text().includes("Tổng hồ sơ ứng tuyển"));
    assert.equal(summaryAttempts, 2);
    // Two reads per load: the top scores and the rows without a total.
    assert.equal(rowsAttempts, 4);
  } finally {
    view.unmount();
  }
});

test("OverviewDesk 403 forbidden keeps WorkflowGuide and shows permission notice without fake zeros", async () => {
  setBlindScoring(false);
  const loadedCounts = [];

  const session = fakeSession(async () => ({
    response: { ok: false, status: 403 },
    error: { code: "ACCESS_DENIED", message: "Không có quyền." },
  }));

  const view = mount(OverviewDesk, {
    session,
    navigate: () => {},
    openReview: () => {},
    onSummaryLoaded: (count) => loadedCounts.push(count),
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    await view.waitFor(
      () =>
        view.text().includes("Chưa có quyền xem số liệu.") &&
        !view.text().includes("Đang tải danh sách hồ sơ"),
    );
    const text = view.text();
    assert.match(text, /Bắt đầu từ đây/u);
    assert.match(text, /Chưa có quyền xem số liệu\./u);
    assert.equal(text.includes("Tổng hồ sơ ứng tuyển"), false);
    assert.equal(text.includes("Hồ sơ đang chờ chấm"), false);
    assert.equal(
      view.find((n) => n.props["data-slot"] === "cv-donut-chart"),
      null,
    );
    assert.equal(
      view.find((n) => n.props.role === "alert"),
      null,
    );
    assert.deepEqual(loadedCounts, [0]);
  } finally {
    view.unmount();
  }
});

test("OverviewDesk masks candidate real names in PendingQueueCard while blind scoring is ON", async () => {
  setBlindScoring(true);
  const session = fakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/reports/summary") {
      return { response: { ok: true, status: 200 }, data: sampleSummary() };
    }
    if (apiPath === "/staff/v1/reports/applications") {
      return {
        response: { ok: true, status: 200 },
        data: {
          as_of: "2026-12-22T02:00:00Z",
          sort: "total_desc",
          limit: 25,
          next_after: null,
          constraints: { page_size: 25, max_page_size: 100 },
          items: sampleRows(),
        },
      };
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });

  const view = mount(OverviewDesk, {
    session,
    navigate: () => {},
    openReview: () => {},
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    const alias2 = blindAlias("app-unknown-2");
    const alias3 = blindAlias("app-pending-3");
    await view.waitFor(() => view.text().includes(alias2));
    const text = view.text();
    assert.ok(text.includes(alias2));
    assert.ok(text.includes(alias3));
    assert.equal(text.includes("Lê Thu Hương"), false);
    assert.equal(text.includes("Nguyễn Thị Minh Thư"), false);
    assert.equal(text.includes("Phạm Minh Khoa"), false);
  } finally {
    view.unmount();
    setBlindScoring(false);
  }
});

test("OverviewDesk lists waiting applications even when a full page of scored rows sorts before them", async () => {
  setBlindScoring(false);
  const [scored, , pending] = sampleRows();
  const queries = [];
  const session = fakeSession(async (apiPath, options) => {
    if (apiPath === "/staff/v1/reports/summary") {
      return { response: { ok: true, status: 200 }, data: sampleSummary() };
    }
    if (apiPath === "/staff/v1/reports/applications") {
      const query = options.params.query;
      queries.push(query);
      // The server's order: every row with a total first. A cursor without a total starts
      // after all of them.
      const waitingOnly = Boolean(query.after_id) && !query.after_total;
      return {
        response: { ok: true, status: 200 },
        data: {
          as_of: "2026-12-22T02:00:00Z",
          sort: "total_desc",
          limit: 25,
          next_after: waitingOnly ? null : { id: "row-24", total: "4.00" },
          constraints: { page_size: 25, max_page_size: 100 },
          items: waitingOnly
            ? [pending]
            : Array.from({ length: 25 }, (_, index) => ({
                ...scored,
                application_id: `row-${String(index)}`,
              })),
        },
      };
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });
  const view = mount(OverviewDesk, {
    session,
    navigate: () => {},
    openReview: () => {},
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    await view.waitFor(() => view.text().includes(pending.candidate_name));
    assert.equal(queries.length, 2);
    const {
      not_assessed,
      total_unknown,
      scored: total,
    } = sampleSummary().assessments;
    const text = view.text();
    assert.ok(
      text.includes(`Chờ chấm (${String(not_assessed + total_unknown)})`),
    );
    assert.ok(text.includes(`Điểm cao nhất (${String(total)})`));
  } finally {
    view.unmount();
  }
});

test("the AI tab never says there is no finished proposal when the summary counts some", async () => {
  setBlindScoring(false);
  for (const [completed, expected] of [
    [3, "Chưa có hồ sơ có đề xuất AI trong số hồ sơ đã tải ở đây"],
    [0, "Không có hồ sơ nào trong bộ lọc này."],
  ]) {
    const summary = sampleSummary();
    const session = fakeSession(async (apiPath) =>
      apiPath === "/staff/v1/reports/summary"
        ? {
            response: { ok: true, status: 200 },
            data: { ...summary, ai_jobs: { ...summary.ai_jobs, completed } },
          }
        : {
            response: { ok: true, status: 200 },
            data: {
              as_of: "2026-12-22T02:00:00Z",
              sort: "total_desc",
              limit: 25,
              next_after: null,
              constraints: { page_size: 25, max_page_size: 100 },
              items: sampleRows().map((row) => ({
                ...row,
                ai_job_state: null,
              })),
            },
          },
    );
    const view = mount(OverviewDesk, {
      session,
      navigate: () => {},
      openReview: () => {},
      permissions: [],
      openPosition: () => {},
      openCompany: () => {},
    });
    try {
      const tab = () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Có đề xuất AI",
        );
      await view.waitFor(() => tab() && view.find((n) => n.type === "table"));
      tab().props.onClick();
      await view.waitFor(() => view.text().includes(expected));
    } finally {
      view.unmount();
    }
  }
});

test("PendingQueueCard computes clean initials in normal & blind modes, wraps long names, and gives each Chấm điểm link a distinct accessible name", async () => {
  const longName =
    "Nguyễn Thị Công Tằng Tôn Nữ Hoàng Hậu Minh Nguyệt Ánh Tuyết Bạch Dương (giả định)";
  const customRows = [
    {
      ...sampleRows()[1],
      application_id: "app-paren-1",
      candidate_name: "Nguyễn Minh Anh (giả định)",
    },
    {
      ...sampleRows()[2],
      application_id: "app-long-2",
      candidate_name: longName,
    },
  ];
  const session = fakeSession(async (apiPath) =>
    apiPath === "/staff/v1/reports/summary"
      ? { response: { ok: true, status: 200 }, data: sampleSummary() }
      : {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            constraints: { page_size: 25, max_page_size: 100 },
            items: customRows,
          },
        },
  );

  setBlindScoring(false);
  const view = mount(OverviewDesk, {
    session,
    navigate: () => {},
    openReview: () => {},
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    await view.waitFor(() =>
      view.text().includes("Nguyễn Minh Anh (giả định)"),
    );
    const avatars = view
      .findAll(
        (n) =>
          n.type === "span" &&
          n.props["aria-hidden"] === "true" &&
          String(n.props.className ?? "").includes("size-8"),
      )
      .map((n) => n.text().trim());
    assert.equal(avatars[0], "NA");
    assert.equal(avatars.includes("(Đ"), false);

    const longNameParagraph = view.find(
      (n) => n.type === "p" && n.text().includes(longName),
    );
    assert.ok(longNameParagraph);
    assert.equal(
      String(longNameParagraph.props.className ?? "").includes(
        "whitespace-nowrap",
      ),
      false,
    );

    const links = view.findAll(
      (n) => n.type === "a" && n.text().includes("Chấm điểm"),
    );
    assert.equal(links.length, 2);
    assert.equal("isPendingRow" in pendingQueueModule, false);
    assert.equal(links[0].props.href, `#${reviewHash("app-paren-1")}`);
    assert.equal(links[1].props.href, `#${reviewHash("app-long-2")}`);
    assert.equal(
      links[0].props["aria-label"],
      "Chấm điểm — Mở màn hình chấm điểm của Nguyễn Minh Anh (giả định)",
    );
    assert.equal(
      links[1].props["aria-label"],
      `Chấm điểm — Mở màn hình chấm điểm của ${longName}`,
    );

    setBlindScoring(true);
    await view.flush();
    const blindAvatars = view
      .findAll(
        (n) =>
          n.type === "span" &&
          n.props["aria-hidden"] === "true" &&
          String(n.props.className ?? "").includes("size-8"),
      )
      .map((n) => n.text().trim());
    assert.deepEqual(blindAvatars, ["UV", "UV"]);
    assert.equal(blindAvatars.includes("V#"), false);

    const blindLinks = view.findAll(
      (n) => n.type === "a" && n.text().includes("Chấm điểm"),
    );
    assert.equal(
      blindLinks[0].props["aria-label"],
      `Chấm điểm — Mở màn hình chấm điểm của ${blindAlias("app-paren-1")}`,
    );
    assert.equal(
      blindLinks[1].props["aria-label"],
      `Chấm điểm — Mở màn hình chấm điểm của ${blindAlias("app-long-2")}`,
    );
    assert.equal(view.text().includes("Nguyễn Minh Anh"), false);
  } finally {
    view.unmount();
    setBlindScoring(false);
  }
});

test("C3: without position.write the 'Tạo vị trí' button is absent on OverviewDesk", async () => {
  setBlindScoring(false);
  const session = fakeSession(async (apiPath) =>
    apiPath === "/staff/v1/reports/summary"
      ? { response: { ok: true, status: 200 }, data: sampleSummary() }
      : {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            constraints: { page_size: 25, max_page_size: 100 },
            items: sampleRows(),
          },
        },
  );
  const view = mount(OverviewDesk, {
    session,
    permissions: ["position.read", "company.read"],
    navigate: () => {},
    openReview: () => {},
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    await view.waitFor(() => view.text().includes("Tổng hồ sơ ứng tuyển"));
    assert.equal(
      view.find((n) => n.type === "button" && n.text().trim() === "Tạo vị trí"),
      null,
    );
  } finally {
    view.unmount();
  }
});

test("OverviewDesk launcher surfaces pending background run, late success handoff without tab, and late failure/kept progress", async () => {
  setBlindScoring(false);
  const openedPositions = [];
  const session = fakeSession(async (apiPath) =>
    apiPath === "/staff/v1/reports/summary"
      ? { response: { ok: true, status: 200 }, data: sampleSummary() }
      : {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            constraints: { page_size: 25, max_page_size: 100 },
            items: sampleRows(),
          },
        },
  );
  const authority = staffAuthorityKey(session);
  let resolveRun;
  const pendingRun = new Promise((resolve) => {
    resolveRun = resolve;
  });
  trackQuickPositionRun(
    session,
    authority,
    OVERVIEW_QUICK_CREATE_SCOPE,
    pendingRun,
  );

  const view = mount(OverviewDesk, {
    session,
    permissions: ["position.read", "position.write", "company.write"],
    navigate: () => {},
    openReview: () => {},
    openPosition: (...args) => {
      openedPositions.push(args);
    },
    openCompany: () => {},
  });
  try {
    await view.waitFor(() => view.text().includes("Tổng hồ sơ ứng tuyển"));
    const createBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Tạo vị trí"),
    );
    assert.ok(createBtn);
    assert.equal(createBtn.props["aria-disabled"], true);
    assert.ok(
      view.text().includes("Lần tạo vị trí trước vẫn đang chờ máy chủ trả lời"),
    );

    resolveRun({
      companyId: "comp-1",
      companyName: "Công ty mẫu",
      positionId: "pos-bg-1",
      jdId: "jd-bg-1",
      sourceId: "src-bg-1",
      hasJd: true,
      sourceSaved: true,
      sourceFailure: null,
    });
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text() === "Mở vị trí vừa tạo",
        ) !== null,
    );
    assert.ok(
      view
        .text()
        .includes("Đã tạo vị trí, duyệt mô tả công việc và ghi làm nguồn."),
    );
    const openBtn = view.find(
      (n) => n.type === "button" && n.text() === "Mở vị trí vừa tạo",
    );
    openBtn.props.onClick();
    await view.flush();
    assert.deepEqual(openedPositions, [["comp-1", "pos-bg-1"]]);
  } finally {
    view.unmount();
  }

  // Late failure + kept checkpoint is shown when returning to Overview.
  const partialCp = {
    ...createQuickCreateCheckpoint(),
    companyId: "comp-kept",
    companyName: "Công ty Giữ Lại",
  };
  keepQuickPositionProgress(session, authority, OVERVIEW_QUICK_CREATE_SCOPE, {
    checkpoint: partialCp,
    draft: {
      companyMode: "new",
      existingCompanyId: "",
      existingCompanyName: "",
      newCompanyName: "Công ty Giữ Lại",
      newCompanyLocation: "",
      title: "Chuyên viên QA",
      jdContent: "",
      jdSource: "",
      jdUsageRight: "",
      referenceDate: "",
      advancedOpen: false,
    },
  });
  keepQuickPositionFailure(
    session,
    authority,
    OVERVIEW_QUICK_CREATE_SCOPE,
    "Không kết nối được máy chủ.",
  );

  const view2 = mount(OverviewDesk, {
    session,
    permissions: ["position.read", "position.write", "company.write"],
    navigate: () => {},
    openReview: () => {},
    openPosition: (...args) => {
      openedPositions.push(args);
    },
    openCompany: () => {},
  });
  try {
    await view2.waitFor(() =>
      view2.text().includes("Lần tạo vị trí trước chưa xong"),
    );
    assert.ok(view2.text().includes("Không kết nối được máy chủ."));
    assert.ok(
      view2.find(
        (n) => n.type === "button" && n.text() === "Thử lại tạo vị trí",
      ),
    );
  } finally {
    view2.unmount();
  }
});

test("OverviewDesk ready state renders 4 KPIs, Unknown badge, AI disclaimer, 2 donut charts, 3-step guide, and primary action", async () => {
  setBlindScoring(false);
  const navigated = [];
  const openedReviews = [];
  const loadedCounts = [];

  const session = fakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/reports/summary") {
      return { response: { ok: true, status: 200 }, data: sampleSummary() };
    }
    if (apiPath === "/staff/v1/reports/applications") {
      return {
        response: { ok: true, status: 200 },
        data: {
          as_of: "2026-12-22T02:00:00Z",
          sort: "total_desc",
          limit: 25,
          next_after: null,
          constraints: { page_size: 25, max_page_size: 100 },
          items: sampleRows(),
        },
      };
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });

  const view = mount(OverviewDesk, {
    session,
    navigate: (route) => navigated.push(route),
    openReview: (id) => openedReviews.push(id),
    onSummaryLoaded: (count) => loadedCounts.push(count),
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    await view.waitFor(
      () =>
        view.text().includes("Tổng hồ sơ ứng tuyển") &&
        view.text().includes("Lê Thu Hương"),
    );

    assert.ok(
      view.tree()[0]?.props && "data-cv-screen" in view.tree()[0].props,
      "OverviewDesk root must carry data-cv-screen",
    );
    assert.deepEqual(loadedCounts, [4]);

    const text = view.text();
    assert.match(text, /Bắt đầu từ đây/u);
    assert.match(text, /Tạo vị trí tuyển dụng/u);
    assert.match(text, /Nạp CV/u);
    assert.match(text, /Chấm điểm/u);
    assert.match(text, /Tổng hồ sơ ứng tuyển/u);
    assert.match(text, /Chờ chấm điểm/u);
    assert.match(text, /Đang phỏng vấn/u);
    assert.match(text, /Đã tuyển/u);
    // Unknown count is shown explicitly and never coerced to 0.
    assert.match(text, /Chưa rõ:\s*3/u);
    assert.match(text, /Chưa xác định/u);
    // AI disclaimer stays visible in the header InfoHint.
    assert.match(
      text,
      /đề xuất AI chỉ để tham khảo và không được tính là điểm\. Mức “Chưa rõ” không tính là 0\./u,
    );
    // Two donut charts render by default, without the old "Bảng số" table toggle.
    assert.equal(
      view.findAll((n) => n.props["data-slot"] === "cv-donut-chart").length,
      2,
    );
    assert.equal(
      view.find((n) => n.type === "button" && n.text().includes("Bảng số")),
      null,
    );
    // Removed header buttons must stay absent.
    assert.equal(
      view.find(
        (n) => n.type === "button" && n.text().includes("Quản lý ứng viên"),
      ),
      null,
    );
    assert.equal(
      view.find((n) => n.type === "button" && n.text().includes("Chấm hồ sơ")),
      null,
    );

    // Without the permission to create, the guide's first step leads to the positions.
    const createPosBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Tạo vị trí tuyển dụng"),
    );
    assert.ok(createPosBtn);
    createPosBtn.props.onClick();
    assert.equal(navigated.at(-1), "positions");
    assert.deepEqual(openedReviews, []);
  } finally {
    view.unmount();
  }
});

test("waiting applications come before the charts", async () => {
  setBlindScoring(false);
  const navigated = [];
  const session = fakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/reports/summary") {
      return { response: { ok: true, status: 200 }, data: sampleSummary() };
    }
    if (apiPath === "/staff/v1/reports/applications") {
      return {
        response: { ok: true, status: 200 },
        data: {
          as_of: "2026-12-22T02:00:00Z",
          sort: "total_desc",
          limit: 25,
          next_after: null,
          constraints: { page_size: 25, max_page_size: 100 },
          items: sampleRows(),
        },
      };
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });

  const view = mount(OverviewDesk, {
    session,
    navigate: (route) => navigated.push(route),
    openReview: () => {},
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    await view.waitFor(
      () =>
        view.text().includes("Hồ sơ đang chờ chấm") &&
        view.text().includes("Tiến độ hồ sơ theo giai đoạn"),
    );

    const text = view.text();
    const pendingIdx = text.indexOf("Hồ sơ đang chờ chấm");
    const stageChartIdx = text.indexOf("Tiến độ hồ sơ theo giai đoạn");
    const evalChartIdx = text.indexOf("Kết quả đánh giá");
    assert.ok(pendingIdx > -1 && stageChartIdx > -1 && evalChartIdx > -1);
    assert.ok(
      pendingIdx < stageChartIdx,
      "Pending queue must render before stage donut chart",
    );
    assert.ok(
      pendingIdx < evalChartIdx,
      "Pending queue must render before evaluation donut chart",
    );

    assert.equal(
      view.find(
        (n) => n.type === "button" && n.text().includes("Quản lý ứng viên"),
      ),
      null,
    );
    assert.equal(
      view.find((n) => n.type === "button" && n.text().includes("Chấm hồ sơ")),
      null,
    );

    clearScreenMemory();
    rememberScreen(session, REVIEW_LIST_MEMORY_KEY, {
      filter: "scored",
      term: "cũ",
    });
    const pendingMetricBtn = view.find(
      (n) =>
        n.type === "button" &&
        n.text().includes("Chờ chấm điểm") &&
        n.text().includes("Mở danh sách chờ chấm"),
    );
    assert.ok(pendingMetricBtn);
    assert.equal(pendingMetricBtn.props["aria-label"], undefined);
    assert.match(pendingMetricBtn.text(), /Chưa rõ:\s*3/u);
    pendingMetricBtn.props.onClick();
    assert.equal(navigated.at(-1), "review");
    assert.deepEqual(takeScreen(session, REVIEW_LIST_MEMORY_KEY), {
      filter: "pending",
      term: "",
      blind: false,
    });

    const seeAllBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Xem tất cả",
    );
    assert.ok(seeAllBtn);
    seeAllBtn.props.onClick();
    assert.deepEqual(navigated, ["review", "review"]);
  } finally {
    clearScreenMemory();
    view.unmount();
  }
});

test("a closed guide stays closed", async () => {
  setBlindScoring(false);
  const store = new Map();
  let activeStorage = {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
  };

  // Keep harness window alive across unmount/remount so fake localStorage persists.
  const anchor = mount(() => null);
  const prevDescriptor = Object.getOwnPropertyDescriptor(
    globalThis.window,
    "localStorage",
  );
  Object.defineProperty(globalThis.window, "localStorage", {
    configurable: true,
    get() {
      return activeStorage;
    },
  });

  const pendingSession = fakeSession(() => new Promise(() => {}));
  const findGuideToggle = (mounted) =>
    mounted.find(
      (n) =>
        n.type === "button" && typeof n.props["aria-expanded"] === "boolean",
    );

  let view1;
  let view2;
  let view3;
  try {
    view1 = mount(OverviewDesk, {
      session: pendingSession,
      navigate: () => {},
      openReview: () => {},
      permissions: [],
      openPosition: () => {},
      openCompany: () => {},
    });
    assert.equal(findGuideToggle(view1)?.props["aria-expanded"], true);

    findGuideToggle(view1).props.onClick();
    await view1.flush();
    assert.equal(findGuideToggle(view1)?.props["aria-expanded"], false);
    assert.equal(
      globalThis.window.localStorage.getItem("cv-manager-guide-closed"),
      "true",
    );
    view1.unmount();

    view2 = mount(OverviewDesk, {
      session: pendingSession,
      navigate: () => {},
      openReview: () => {},
      permissions: [],
      openPosition: () => {},
      openCompany: () => {},
    });
    assert.equal(findGuideToggle(view2)?.props["aria-expanded"], false);
    view2.unmount();

    // Restricted localStorage that throws on getItem/setItem must not crash toggling.
    activeStorage = {
      getItem() {
        throw new Error("storage blocked");
      },
      setItem() {
        throw new Error("storage blocked");
      },
    };
    view3 = mount(OverviewDesk, {
      session: pendingSession,
      navigate: () => {},
      openReview: () => {},
      permissions: [],
      openPosition: () => {},
      openCompany: () => {},
    });
    assert.equal(findGuideToggle(view3)?.props["aria-expanded"], true);
    findGuideToggle(view3).props.onClick();
    await view3.flush();
    assert.equal(findGuideToggle(view3)?.props["aria-expanded"], false);
    findGuideToggle(view3).props.onClick();
    await view3.flush();
    assert.equal(findGuideToggle(view3)?.props["aria-expanded"], true);
    view3.unmount();
  } finally {
    view1?.unmount();
    view2?.unmount();
    view3?.unmount();
    store.clear();
    if (prevDescriptor) {
      Object.defineProperty(globalThis.window, "localStorage", prevDescriptor);
    } else {
      delete globalThis.window.localStorage;
    }
    anchor.unmount();
  }
});

test("an empty workspace hides zero metrics and charts and points to Nạp CV", async () => {
  setBlindScoring(false);
  const navigated = [];

  const emptySummary = sampleSummary({
    applications: 0,
    stages: {
      received: 0,
      evaluating: 0,
      interview: 0,
      hired: 0,
      not_continuing: 0,
    },
    assessments: {
      scored: 0,
      not_assessed: 0,
      total_unknown: 0,
      ai_assisted: 0,
    },
    recommendations: { tot: 0, xem_xet: 0, pending: 0, loai: 0 },
    ai_jobs: { completed: 0, queued: 0, running: 0, none: 0, failed: 0 },
  });
  const emptySession = fakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/reports/summary") {
      return { response: { ok: true, status: 200 }, data: emptySummary };
    }
    if (apiPath === "/staff/v1/reports/applications") {
      return {
        response: { ok: true, status: 200 },
        data: {
          as_of: "2026-12-22T02:00:00Z",
          sort: "total_desc",
          limit: 25,
          next_after: null,
          constraints: { page_size: 25, max_page_size: 100 },
          items: [],
        },
      };
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });

  const emptyView = mount(OverviewDesk, {
    session: emptySession,
    navigate: (route) => navigated.push(route),
    openReview: () => {},
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    await emptyView.waitFor(() =>
      emptyView
        .text()
        .includes("Chưa có CV nào để chấm. Mở một vị trí rồi bấm Nạp CV."),
    );
    const text = emptyView.text();
    assert.match(text, /Tổng quan/u);
    assert.match(text, /Bắt đầu từ đây/u);
    assert.equal(text.includes("Tổng hồ sơ ứng tuyển"), false);
    assert.equal(
      emptyView.findAll((n) => n.props["data-slot"] === "cv-donut-chart")
        .length,
      0,
    );

    const openPosBtn = emptyView.find(
      (n) => n.type === "button" && n.text().trim() === "Mở vị trí tuyển dụng",
    );
    assert.ok(openPosBtn);
    openPosBtn.props.onClick();
    assert.equal(navigated.at(-1), "positions");
  } finally {
    emptyView.unmount();
  }

  // Non-empty workspace with all AI jobs finished hides the AI-job counter block.
  const quietAiSession = fakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/reports/summary") {
      return {
        response: { ok: true, status: 200 },
        data: sampleSummary({
          applications: 5,
          ai_jobs: { completed: 5, queued: 0, running: 0, none: 0, failed: 0 },
        }),
      };
    }
    return {
      response: { ok: true, status: 200 },
      data: {
        as_of: "2026-12-22T02:00:00Z",
        sort: "total_desc",
        limit: 25,
        next_after: null,
        constraints: { page_size: 25, max_page_size: 100 },
        items: sampleRows(),
      },
    };
  });
  const quietView = mount(OverviewDesk, {
    session: quietAiSession,
    navigate: () => {},
    openReview: () => {},
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    await quietView.waitFor(() =>
      quietView.text().includes("Kết quả đánh giá"),
    );
    assert.equal(quietView.text().includes("Đang chạy và chờ:"), false);
    assert.equal(
      quietView.find((n) => n.type === "dl"),
      null,
    );
  } finally {
    quietView.unmount();
  }

  // When an AI job is running, the AI-job counter block appears.
  const activeAiSession = fakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/reports/summary") {
      return {
        response: { ok: true, status: 200 },
        data: sampleSummary({
          applications: 5,
          ai_jobs: { completed: 4, queued: 0, running: 1, none: 0, failed: 0 },
        }),
      };
    }
    return {
      response: { ok: true, status: 200 },
      data: {
        as_of: "2026-12-22T02:00:00Z",
        sort: "total_desc",
        limit: 25,
        next_after: null,
        constraints: { page_size: 25, max_page_size: 100 },
        items: sampleRows(),
      },
    };
  });
  const activeView = mount(OverviewDesk, {
    session: activeAiSession,
    navigate: () => {},
    openReview: () => {},
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    await activeView.waitFor(() =>
      activeView.text().includes("Kết quả đánh giá"),
    );
    assert.ok(activeView.find((n) => n.type === "dl"));
    assert.match(activeView.text(), /Đề xuất AI/u);
    assert.match(activeView.text(), /Đang chạy và chờ:\s*1/u);
  } finally {
    activeView.unmount();
  }
});

test("when every consent has expired, Overview stays out of empty-workspace mode and points to Ứng viên", async () => {
  setBlindScoring(false);
  const navigated = [];
  let resolveSummary;
  const summaryPromise = new Promise((resolve) => {
    resolveSummary = resolve;
  });

  const lockedSummary = sampleSummary({
    applications: 0,
    locked_by_consent: 5,
    stages: {
      received: 0,
      evaluating: 0,
      interview: 0,
      hired: 0,
      not_continuing: 0,
    },
    assessments: {
      scored: 0,
      not_assessed: 0,
      total_unknown: 0,
      ai_assisted: 0,
    },
    recommendations: { tot: 0, xem_xet: 0, pending: 0, loai: 0 },
    ai_jobs: { completed: 0, queued: 0, running: 0, none: 0, failed: 0 },
  });
  const session = fakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/reports/summary") {
      return summaryPromise;
    }
    if (apiPath === "/staff/v1/reports/applications") {
      return {
        response: { ok: true, status: 200 },
        data: {
          as_of: "2026-12-22T02:00:00Z",
          sort: "total_desc",
          limit: 25,
          next_after: null,
          constraints: { page_size: 25, max_page_size: 100 },
          items: [],
        },
      };
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });

  const view = mount(OverviewDesk, {
    session,
    navigate: (route) => navigated.push(route),
    openReview: () => {},
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    // Rows resolved empty before summary: must wait for summary instead of flashing newcomer text.
    await view.flush();
    assert.equal(view.text().includes("Chưa có CV nào để chấm"), false);

    resolveSummary({
      response: { ok: true, status: 200 },
      data: lockedSummary,
    });
    await view.waitFor(() =>
      view
        .text()
        .includes(
          "5 hồ sơ đang khóa vì đồng ý đã hết hạn. Mở Ứng viên để gia hạn.",
        ),
    );
    const text = view.text();
    assert.equal(text.includes("Chưa có CV nào để chấm"), false);
    assert.ok(text.includes("Tổng hồ sơ ứng tuyển"));
    assert.equal(
      view.findAll((n) => n.props["data-slot"] === "cv-donut-chart").length,
      2,
    );

    const openCandidatesBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Mở Ứng viên",
    );
    assert.ok(openCandidatesBtn);
    openCandidatesBtn.props.onClick();
    assert.equal(navigated.at(-1), "candidates");
  } finally {
    view.unmount();
  }
});

test("OverviewDesk hides newcomer copy and offers retry when rows are empty and summary fails or is forbidden", async () => {
  setBlindScoring(false);
  let summaryMode = "failed";
  let summaryAttempts = 0;

  const session = fakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/reports/summary") {
      summaryAttempts += 1;
      if (summaryMode === "failed") {
        return {
          response: { ok: false, status: 503 },
          error: {
            code: "REPORT_UNAVAILABLE",
            message: "Dịch vụ báo cáo tạm thời gián đoạn.",
          },
        };
      }
      if (summaryMode === "forbidden") {
        return {
          response: { ok: false, status: 403 },
          error: { code: "ACCESS_DENIED", message: "Không có quyền." },
        };
      }
      return {
        response: { ok: true, status: 200 },
        data: sampleSummary({
          applications: 0,
          locked_by_consent: 5,
          stages: {
            received: 0,
            evaluating: 0,
            interview: 0,
            hired: 0,
            not_continuing: 0,
          },
          assessments: {
            scored: 0,
            not_assessed: 0,
            total_unknown: 0,
            ai_assisted: 0,
          },
          recommendations: { tot: 0, xem_xet: 0, pending: 0, loai: 0 },
          ai_jobs: { completed: 0, queued: 0, running: 0, none: 0, failed: 0 },
        }),
      };
    }
    if (apiPath === "/staff/v1/reports/applications") {
      return {
        response: { ok: true, status: 200 },
        data: {
          as_of: "2026-12-22T02:00:00Z",
          sort: "total_desc",
          limit: 25,
          next_after: null,
          constraints: { page_size: 25, max_page_size: 100 },
          items: [],
        },
      };
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });

  const view = mount(OverviewDesk, {
    session,
    navigate: () => {},
    openReview: () => {},
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    await view.waitFor(
      () =>
        view.findAll((n) => n.props.role === "alert").length === 2 &&
        !view.text().includes("Đang tải danh sách hồ sơ"),
    );
    assert.equal(view.text().includes("Chưa có CV nào để chấm"), false);
    const retryButtons = view.findAll(
      (n) => n.type === "button" && n.text().includes("Thử lại"),
    );
    assert.equal(retryButtons.length, 2);

    summaryMode = "ready";
    retryButtons[1].props.onClick();
    await view.flush();
    await view.waitFor(() =>
      view
        .text()
        .includes(
          "5 hồ sơ đang khóa vì đồng ý đã hết hạn. Mở Ứng viên để gia hạn.",
        ),
    );
    assert.equal(summaryAttempts, 2);
  } finally {
    view.unmount();
  }

  summaryMode = "forbidden";
  const forbiddenView = mount(OverviewDesk, {
    session,
    navigate: () => {},
    openReview: () => {},
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    await forbiddenView.waitFor(() =>
      forbiddenView
        .text()
        .includes(
          "Chưa đọc được danh sách hồ sơ. Kiểm tra kết nối rồi thử lại.",
        ),
    );
    assert.equal(
      forbiddenView.text().includes("Chưa có CV nào để chấm"),
      false,
    );
    assert.ok(forbiddenView.find((n) => n.props.role === "alert"));
    assert.ok(
      forbiddenView.find(
        (n) => n.type === "button" && n.text().trim() === "Thử lại",
      ),
    );
  } finally {
    forbiddenView.unmount();
  }
});

test("OverviewDesk clears remembered candidate search and paging when opening Ứng viên from the locked notice", async () => {
  setBlindScoring(false);
  const { CANDIDATES_QUERY_MEMORY_KEY, CANDIDATES_SEARCH_MEMORY_KEY } =
    loadTsxModule("apps/desktop/src/candidates/list-memory.ts");
  const navigated = [];
  const session = fakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/reports/summary") {
      return {
        response: { ok: true, status: 200 },
        data: sampleSummary({
          applications: 0,
          locked_by_consent: 5,
          stages: {
            received: 0,
            evaluating: 0,
            interview: 0,
            hired: 0,
            not_continuing: 0,
          },
          assessments: {
            scored: 0,
            not_assessed: 0,
            total_unknown: 0,
            ai_assisted: 0,
          },
          recommendations: { tot: 0, xem_xet: 0, pending: 0, loai: 0 },
          ai_jobs: { completed: 0, queued: 0, running: 0, none: 0, failed: 0 },
        }),
      };
    }
    if (apiPath === "/staff/v1/reports/applications") {
      return {
        response: { ok: true, status: 200 },
        data: {
          as_of: "2026-12-22T02:00:00Z",
          sort: "total_desc",
          limit: 25,
          next_after: null,
          constraints: { page_size: 25, max_page_size: 100 },
          items: [],
        },
      };
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });

  clearScreenMemory();
  rememberScreen(session, CANDIDATES_SEARCH_MEMORY_KEY, "Nguyễn");
  rememberScreen(session, CANDIDATES_QUERY_MEMORY_KEY, {
    after: "cursor-2",
    before: [null],
    text: "Nguyễn",
    archived: true,
  });

  const view = mount(OverviewDesk, {
    session,
    navigate: (route) => navigated.push(route),
    openReview: () => {},
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  try {
    await view.waitFor(
      () =>
        view.find(
          (n) => n.type === "button" && n.text().trim() === "Mở Ứng viên",
        ) !== null,
    );
    view
      .find((n) => n.type === "button" && n.text().trim() === "Mở Ứng viên")
      .props.onClick();
    await view.flush();

    assert.equal(navigated.at(-1), "candidates");
    assert.equal(takeScreen(session, CANDIDATES_SEARCH_MEMORY_KEY), "");
    assert.deepEqual(takeScreen(session, CANDIDATES_QUERY_MEMORY_KEY), {
      after: null,
      before: [],
      text: "",
      archived: false,
    });
  } finally {
    clearScreenMemory();
    view.unmount();
  }
});

test("Tạo vị trí opens the quick position dialog when staff can write positions", async () => {
  setBlindScoring(false);
  const navigated = [];
  const ticket = { generation: 1 };
  const session = {
    context: {
      realmKey: "synthetic-overview",
      mode: "standalone",
      origin: "http://127.0.0.1:0",
      instanceId: "inst-1",
    },
    identity: () => ({
      instance_id: "inst-1",
      tenant_id: "tenant-1",
      user_id: "user-1",
      session_id: "sess-overview",
      role: "recruiter",
      login_name: "nv.overview",
      expires_at: "2099-01-01T00:00:00Z",
    }),
    ticket: () => ticket,
    isCurrent: (value) => value === ticket,
    subscribe: () => () => {},
    client: () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/reports/summary") {
          return { response: { ok: true, status: 200 }, data: sampleSummary() };
        }
        if (apiPath === "/staff/v1/reports/applications") {
          return {
            response: { ok: true, status: 200 },
            data: {
              as_of: "2026-12-22T02:00:00Z",
              sort: "total_desc",
              limit: 25,
              next_after: null,
              constraints: { page_size: 25, max_page_size: 100 },
              items: sampleRows(),
            },
          };
        }
        if (apiPath === "/staff/v1/companies") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                {
                  id: "comp-1",
                  name: "Công ty An Bình",
                  office_location: "Hà Nội",
                  archived_at: null,
                  revision: 1,
                },
              ],
              next_after: null,
              constraints: { name_characters: 120, location_characters: 120 },
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    }),
  };

  const view = mount(OverviewDesk, {
    session,
    permissions: ["position.write", "company.write"],
    navigate: (route) => navigated.push(route),
    openReview: () => {},
    openPosition: () => {},
    openCompany: () => {},
  });
  const proto = globalThis.HTMLElement?.prototype;
  const hadOwnContains =
    proto !== undefined &&
    Object.prototype.hasOwnProperty.call(proto, "contains");
  const prevContains = proto?.contains;
  if (proto && typeof prevContains !== "function") {
    proto.contains = function contains(target) {
      if (!target) return false;
      if (this === target) return true;
      const walk = (nodes) =>
        Array.isArray(nodes) &&
        nodes.some(
          (child) =>
            child === target ||
            (child && typeof child === "object" && walk(child.children)),
        );
      return walk(this.children);
    };
  }
  try {
    await view.waitFor(() => view.text().includes("Tổng hồ sơ ứng tuyển"));
    const createPosBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Tạo vị trí",
    );
    assert.ok(createPosBtn);
    createPosBtn.props.onClick();
    await view.waitFor(() => view.find((n) => n.props.role === "dialog"));
    view
      .find((n) => n.type === "button" && n.text() === "Đóng")
      .props.onClick();
    await view.waitFor(
      () => view.find((n) => n.props.role === "dialog") === null,
    );
    // The guide's first step opens the same dialog.
    view
      .find(
        (n) =>
          n.type === "button" && n.text().includes("Tạo vị trí tuyển dụng"),
      )
      .props.onClick();
    await view.waitFor(() => view.find((n) => n.props.role === "dialog"));

    const dialog = view.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    assert.deepEqual(navigated, []);
  } finally {
    view.unmount();
    if (proto && typeof prevContains !== "function") {
      if (hadOwnContains) proto.contains = prevContains;
      else delete proto.contains;
    }
  }
});

test("2/khung-1: OverviewDesk treats 403 APPLICATION_ACCESS_DENIED as retryable error instead of missing role permission", async () => {
  setBlindScoring(false);
  const accessDeniedMsg =
    "Ứng viên đã gỡ khỏi danh sách, hoặc đồng ý xử lý dữ liệu đã hết hạn hay đã rút lại. Mở hồ sơ ứng viên để kiểm tra.";

  // 1. Both summary and applications return 403 APPLICATION_ACCESS_DENIED, then succeed on retry.
  {
    let fail = true;
    const loadedCounts = [];
    const session = fakeSession(async (apiPath) => {
      if (fail) {
        return {
          response: { ok: false, status: 403 },
          error: {
            code: "APPLICATION_ACCESS_DENIED",
            message: accessDeniedMsg,
          },
        };
      }
      if (apiPath === "/staff/v1/reports/summary") {
        return { response: { ok: true, status: 200 }, data: sampleSummary() };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            constraints: { page_size: 25, max_page_size: 100 },
            items: sampleRows(),
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    });

    const view = mount(OverviewDesk, {
      session,
      navigate: () => {},
      openReview: () => {},
      onSummaryLoaded: (count) => loadedCounts.push(count),
      permissions: [],
      openPosition: () => {},
      openCompany: () => {},
    });
    try {
      await view.waitFor(
        () => view.findAll((n) => n.props.role === "alert").length === 2,
      );
      assert.deepEqual(loadedCounts, []);
      const text = view.text();
      assert.equal(text.includes("Chưa có quyền xem số liệu."), false);
      assert.equal(text.includes("Chưa có quyền xem danh sách hồ sơ."), false);
      assert.ok(text.includes("Hồ sơ đang chờ chấm"));
      assert.ok(
        view
          .findAll((n) => n.props.role === "alert")
          .every((n) => n.text().includes(accessDeniedMsg)),
      );

      fail = false;
      const retryBtn = view.find(
        (n) => n.type === "button" && n.text().includes("Thử lại"),
      );
      assert.ok(retryBtn);
      retryBtn.props.onClick();
      await view.flush();

      await view.waitFor(
        () =>
          view.text().includes("Tổng hồ sơ ứng tuyển") &&
          view.text().includes("Lê Thu Hương"),
      );
      assert.deepEqual(loadedCounts, [4]);
    } finally {
      view.unmount();
    }
  }

  // 2. Only applications returns 403 APPLICATION_ACCESS_DENIED while summary succeeds.
  {
    let rowsFail = true;
    const session = fakeSession(async (apiPath) => {
      if (apiPath === "/staff/v1/reports/summary") {
        return { response: { ok: true, status: 200 }, data: sampleSummary() };
      }
      if (apiPath === "/staff/v1/reports/applications") {
        if (rowsFail) {
          return {
            response: { ok: false, status: 403 },
            error: {
              code: "APPLICATION_ACCESS_DENIED",
              message: accessDeniedMsg,
            },
          };
        }
        return {
          response: { ok: true, status: 200 },
          data: {
            as_of: "2026-12-22T02:00:00Z",
            sort: "total_desc",
            limit: 25,
            next_after: null,
            constraints: { page_size: 25, max_page_size: 100 },
            items: sampleRows(),
          },
        };
      }
      return { response: { ok: false, status: 404 }, error: {} };
    });

    const view = mount(OverviewDesk, {
      session,
      navigate: () => {},
      openReview: () => {},
      permissions: [],
      openPosition: () => {},
      openCompany: () => {},
    });
    try {
      await view.waitFor(
        () =>
          view.text().includes("Tổng hồ sơ ứng tuyển") &&
          view.find((n) => n.props.role === "alert") !== null,
      );
      assert.equal(
        view.text().includes("Chưa có quyền xem danh sách hồ sơ."),
        false,
      );
      assert.ok(
        view
          .find((n) => n.props.role === "alert")
          .text()
          .includes(accessDeniedMsg),
      );
      rowsFail = false;
      const retryBtn = view.find(
        (n) => n.type === "button" && n.text().includes("Thử lại"),
      );
      assert.ok(retryBtn);
      retryBtn.props.onClick();
      await view.flush();
      await view.waitFor(() => view.text().includes("Lê Thu Hương"));
    } finally {
      view.unmount();
    }
  }
});

test("PendingQueueCard labels review link Xem đề xuất only when AI completed without a saved assessment", async () => {
  setBlindScoring(false);
  const openedReviews = [];
  const basePending = sampleRows()[2];
  const baseUnknown = sampleRows()[1];
  const baseScored = sampleRows()[0];
  const rows = [
    {
      ...basePending,
      application_id: "app-ai-ready",
      candidate_id: "cand-ai-ready",
      candidate_name: "Nguyễn Đề Xuất",
      ai_job_state: "completed",
      assessment: null,
    },
    {
      ...baseUnknown,
      application_id: "app-unknown-ai",
      candidate_id: "cand-unknown-ai",
      candidate_name: "Lê Đã Chấm Chưa Rõ",
      ai_job_state: "completed",
    },
    {
      ...basePending,
      application_id: "app-failed-ai",
      candidate_id: "cand-failed-ai",
      candidate_name: "Trần AI Lỗi",
      ai_job_state: "failed",
      assessment: null,
    },
    {
      ...basePending,
      application_id: "app-running-ai",
      candidate_id: "cand-running-ai",
      candidate_name: "Phạm AI Chạy",
      ai_job_state: "running",
      assessment: null,
    },
    {
      ...basePending,
      application_id: "app-no-ai",
      candidate_id: "cand-no-ai",
      candidate_name: "Hoàng Chưa AI",
      ai_job_state: null,
      assessment: null,
    },
    {
      ...baseScored,
      application_id: "app-scored-ai",
      candidate_id: "cand-scored-ai",
      candidate_name: "Vũ Đã Có Điểm",
      ai_job_state: "completed",
    },
  ];
  const session = fakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/reports/summary") {
      return { response: { ok: true, status: 200 }, data: sampleSummary() };
    }
    if (apiPath === "/staff/v1/reports/applications") {
      return {
        response: { ok: true, status: 200 },
        data: {
          as_of: "2026-12-22T02:00:00Z",
          sort: "total_desc",
          limit: 25,
          next_after: null,
          constraints: { page_size: 25, max_page_size: 100 },
          items: rows,
        },
      };
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });

  const view = mount(OverviewDesk, {
    session,
    navigate: () => {},
    openReview: (id) => openedReviews.push(id),
    permissions: [],
    openPosition: () => {},
    openCompany: () => {},
  });
  const linkFor = (id) =>
    view.find((n) => n.type === "a" && n.props.href === `#${reviewHash(id)}`);
  try {
    await view.waitFor(() => linkFor("app-ai-ready") !== null);

    // Chờ chấm tab: only unassessed + completed AI shows "Xem đề xuất".
    assert.equal(linkFor("app-ai-ready")?.text().trim(), "Xem đề xuất");
    assert.equal(
      linkFor("app-ai-ready")?.props["aria-label"],
      "Xem đề xuất — Mở màn hình chấm điểm của Nguyễn Đề Xuất",
    );
    assert.equal(linkFor("app-unknown-ai")?.text().trim(), "Chấm điểm");
    assert.equal(
      linkFor("app-unknown-ai")?.props["aria-label"],
      "Chấm điểm — Mở màn hình chấm điểm của Lê Đã Chấm Chưa Rõ",
    );
    assert.equal(linkFor("app-failed-ai")?.text().trim(), "Chấm điểm");
    assert.equal(linkFor("app-running-ai")?.text().trim(), "Chấm điểm");
    assert.equal(linkFor("app-no-ai")?.text().trim(), "Chấm điểm");

    linkFor("app-ai-ready").props.onClick({
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault() {},
    });
    assert.deepEqual(openedReviews, ["app-ai-ready"]);

    // Blind mode keeps the exact label prefix with the blind alias.
    setBlindScoring(true);
    await view.flush();
    assert.equal(linkFor("app-ai-ready")?.text().trim(), "Xem đề xuất");
    assert.equal(
      linkFor("app-ai-ready")?.props["aria-label"],
      `Xem đề xuất — Mở màn hình chấm điểm của ${blindAlias("app-ai-ready")}`,
    );
    assert.equal(
      linkFor("app-unknown-ai")?.props["aria-label"],
      `Chấm điểm — Mở màn hình chấm điểm của ${blindAlias("app-unknown-ai")}`,
    );
    setBlindScoring(false);
    await view.flush();

    // Có đề xuất AI tab: assessed rows keep "Chấm điểm" while unassessed keeps "Xem đề xuất".
    view
      .find((n) => n.type === "button" && n.text().trim() === "Có đề xuất AI")
      .props.onClick();
    await view.flush();
    assert.equal(linkFor("app-ai-ready")?.text().trim(), "Xem đề xuất");
    assert.equal(linkFor("app-unknown-ai")?.text().trim(), "Chấm điểm");
    assert.equal(linkFor("app-scored-ai")?.text().trim(), "Chấm điểm");
    assert.equal(
      linkFor("app-scored-ai")?.props["aria-label"],
      "Chấm điểm — Mở màn hình chấm điểm của Vũ Đã Có Điểm",
    );

    // Điểm cao nhất tab: scored row with completed AI keeps "Chấm điểm".
    view
      .find((n) => n.type === "button" && n.text().includes("Điểm cao nhất"))
      .props.onClick();
    await view.flush();
    assert.equal(linkFor("app-scored-ai")?.text().trim(), "Chấm điểm");
  } finally {
    view.unmount();
    setBlindScoring(false);
  }
});
