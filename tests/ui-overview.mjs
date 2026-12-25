// OverviewDesk states: ready with metrics & charts, loading, error + retry, 403 forbidden,
// Unknown never coerced to 0, AI disclaimer, and blind-scoring candidate name masking.
import assert from "node:assert/strict";
import test from "node:test";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

const { OverviewDesk } = loadTsxModule("apps/desktop/src/overview.tsx");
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

test("OverviewDesk ready state renders 4 KPIs, Unknown badge, AI disclaimer, charts/tables, and primary actions", async () => {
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
          constraints: {
            name_characters: 200,
            location_characters: 200,
            page_size: 20,
            max_page_size: 100,
          },
        },
      };
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });

  const view = mount(OverviewDesk, {
    session,
    permissions: ["position.read", "position.write"],
    navigate: (route) => navigated.push(route),
    openReview: (id) => openedReviews.push(id),
    onSummaryLoaded: (count) => loadedCounts.push(count),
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
    assert.match(text, /Tổng hồ sơ ứng tuyển/u);
    assert.match(text, /Chờ chấm điểm/u);
    assert.match(text, /Đang phỏng vấn/u);
    assert.match(text, /Đã tuyển/u);
    // Unknown count is shown explicitly and never coerced to 0.
    assert.match(text, /Chưa rõ:\s*3/u);
    assert.match(text, /Chưa xác định/u);
    // AI disclaimer stays visible.
    assert.match(
      text,
      /Đề xuất AI chỉ để tham khảo, không được tính là điểm; mức “Chưa rõ” không tính là 0\./u,
    );
    // Two donut charts render by default.
    assert.equal(
      view.findAll((n) => n.props["data-slot"] === "cv-donut-chart").length,
      2,
    );
    // Workflow step 2 uses main's canonical label.
    assert.match(text, /Vị trí tuyển dụng/u);

    // C3: clicking "Tạo vị trí" opens a dialog named "Tạo vị trí" and does not call navigate.
    const createPosBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Tạo vị trí"),
    );
    assert.ok(createPosBtn);
    createPosBtn.props.onClick();
    await view.flush();
    const createDialog = view.find((n) => n.props?.role === "dialog");
    assert.ok(createDialog, "clicking 'Tạo vị trí' must open a dialog");
    const labelId = createDialog.props["aria-labelledby"];
    const dialogTitle = view.find((n) => n.props?.id === labelId);
    assert.equal(dialogTitle?.text(), "Tạo vị trí");
    assert.equal(navigated.length, 0);
    const closeBtn = createDialog.children
      ? view.find((n) => n.type === "button" && n.text() === "Đóng")
      : null;
    assert.ok(closeBtn);
    closeBtn.props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.props?.role === "dialog"),
      null,
    );

    // "Chấm hồ sơ" opens the first pending application.
    const reviewBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Chấm hồ sơ"),
    );
    assert.ok(reviewBtn);
    reviewBtn.props.onClick();
    assert.equal(openedReviews.at(-1), "app-unknown-2");

    // Switching stage donut to "Bảng số" renders the accessible table.
    const tableToggle = view.find(
      (n) => n.type === "button" && n.text().includes("Bảng số"),
    );
    assert.ok(tableToggle);
    tableToggle.props.onClick();
    await view.flush();
    assert.equal(
      view.findAll((n) => n.props["data-slot"] === "cv-donut-chart").length,
      1,
    );
  } finally {
    view.unmount();
  }
});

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
  });
  try {
    const text = view.text();
    assert.match(text, /Các bước làm việc chính/u);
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
    error: { code: "FORBIDDEN", message: "Không có quyền." },
  }));

  const view = mount(OverviewDesk, {
    session,
    navigate: () => {},
    openReview: () => {},
    onSummaryLoaded: (count) => loadedCounts.push(count),
  });
  try {
    await view.waitFor(
      () =>
        view.text().includes("Chưa có quyền xem số liệu.") &&
        !view.text().includes("Đang tải danh sách hồ sơ"),
    );
    const text = view.text();
    assert.match(text, /Các bước làm việc chính/u);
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
    assert.equal(
      links[0].props["aria-label"],
      "Chấm điểm — Mở màn hình đánh giá hồ sơ của Nguyễn Minh Anh (giả định)",
    );
    assert.equal(
      links[1].props["aria-label"],
      `Chấm điểm — Mở màn hình đánh giá hồ sơ của ${longName}`,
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
      `Chấm điểm — Mở màn hình đánh giá hồ sơ của ${blindAlias("app-paren-1")}`,
    );
    assert.equal(
      blindLinks[1].props["aria-label"],
      `Chấm điểm — Mở màn hình đánh giá hồ sơ của ${blindAlias("app-long-2")}`,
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
  });
  try {
    await view.waitFor(() => view.text().includes("Tổng hồ sơ ứng tuyển"));
    assert.equal(
      view.find((n) => n.type === "button" && n.text().includes("Tạo vị trí")),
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
      ok: true,
      created: {
        companyId: "comp-1",
        positionId: "pos-bg-1",
        positionRevision: 1,
        title: "Kỹ sư nền",
        hasJd: true,
        sourceSaved: true,
        sourceFailure: null,
      },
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
