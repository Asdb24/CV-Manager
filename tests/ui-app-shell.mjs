// AppShell, permission-filtered nav groups, Ctrl+K quick search, blind redaction,
// sidebar auto-collapse/pinning, contentWidth, F11 fullscreen, data-cv-screen placement,
// and Light/Dark theme persistence.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const { AppShell, STAFF_NAV_LABELS } = loadTsxModule(
  "packages/ui/src/components/AppShell.tsx",
);
const { staffLabels } = loadTsxModule(
  "packages/ui/src/reference/StaffFrame.tsx",
);
const {
  DISPLAY_PREFERENCES_STORAGE_KEY,
  applyDisplayPreferences,
  defaultDisplayPreferences,
  loadDisplayPreferences,
  saveDisplayPreferences,
} = loadTsxModule("packages/ui/src/presentation.ts");
const { buildNavGroups } = loadTsxModule("apps/desktop/src/nav-groups.ts");
const { fetchQuickSearchHits, searchQuickHits } = loadTsxModule(
  "apps/desktop/src/quick-search.ts",
);
const {
  SIDEBAR_PINNED_STORAGE_KEY,
  buildBreadcrumbTrail,
  loadSidebarPinned,
  resolveContentWidth,
  saveSidebarPinned,
} = loadTsxModule("apps/desktop/src/shell-preferences.ts");
const { FULLSCREEN_EXIT_HINT, FullscreenShortcut } = loadTsxModule(
  "apps/desktop/src/fullscreen.tsx",
);
const { blindAlias } = loadTsxModule("apps/desktop/src/applications/blind.ts");
const { reviewHash } = loadTsxModule(
  "apps/desktop/src/applications/review-route.ts",
);
const { ReviewHeader } = loadTsxModule(
  "apps/desktop/src/applications/review/review-header.tsx",
);
const { focusScreenHeading } = loadTsxModule("apps/desktop/src/focus.ts");
const { PendingQueueCard } = loadTsxModule(
  "apps/desktop/src/overview/pending-queue.tsx",
);
const { ReportTable } = loadTsxModule("apps/desktop/src/reports/table.tsx");
const {
  UnsavedDraftProvider,
  useGuardedRoute,
  useRegisterUnsavedDraft,
  useUnsavedDraft,
} = loadTsxModule("apps/desktop/src/unsaved-guard.tsx");

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function fakeSession(handler) {
  return {
    identity: () => ({
      session_id: "sess-app-shell",
      role: "recruiter",
      login_name: "nv.1",
    }),
    client: () => ({
      GET: (apiPath, options) => handler(apiPath, options),
    }),
  };
}

function findPathTo(nodes, predicate, path = []) {
  for (const node of nodes) {
    if (!node || typeof node !== "object" || !("type" in node)) continue;
    const nextPath = [...path, node];
    if (predicate(node)) return nextPath;
    if (Array.isArray(node.children)) {
      const found = findPathTo(node.children, predicate, nextPath);
      if (found) return found;
    }
  }
  return null;
}

test("buildNavGroups enforces 2-group layout for all roles and permission-gates support/announcements under Khác", () => {
  const noComm = buildNavGroups(["company.read"], {
    unassessedCount: 5,
    unreadSupportMessages: 3,
    unreadAnnouncements: 9,
  });
  assert.deepEqual(
    noComm.map((g) => g.title),
    ["", "Khác"],
  );
  assert.deepEqual(
    noComm[0].items.map((item) => item.id),
    ["overview", "positions", "candidates", "review", "compare", "reports"],
  );
  assert.deepEqual(
    noComm[1].items.map((item) => item.id),
    ["companies"],
  );
  const reviewItem = noComm[0].items.find((item) => item.id === "review");
  assert.equal(reviewItem?.badge, 5);

  const supportOnly = buildNavGroups(["support.read"], {
    unassessedCount: 0,
    unreadSupportMessages: 2,
    unreadAnnouncements: 120,
  });
  assert.deepEqual(
    supportOnly.map((g) => g.title),
    ["", "Khác"],
  );
  assert.deepEqual(
    supportOnly[1].items.map((i) => i.id),
    ["companies", "support"],
  );

  const announcementOnly = buildNavGroups(["announcement.read"], {
    unassessedCount: 0,
    unreadSupportMessages: 2,
    unreadAnnouncements: 120,
  });
  assert.deepEqual(
    announcementOnly[1].items.map((i) => i.id),
    ["companies", "announcements"],
  );

  const both = buildNavGroups(["support.manage", "announcement.read"], {
    unassessedCount: 3,
    unreadSupportMessages: 4,
    unreadAnnouncements: 120,
  });
  assert.deepEqual(
    both[1].items.map((i) => [
      i.id,
      i.label,
      i.badge ?? null,
      i.badgeLabel ?? null,
    ]),
    [
      ["companies", "Công ty", null, null],
      ["support", "Tin nhắn", 4, "4 chưa đọc"],
      ["announcements", "Thông báo chung", 120, "120 chưa đọc"],
    ],
  );
  assert.equal(STAFF_NAV_LABELS.review, "Chấm điểm");
  assert.equal(STAFF_NAV_LABELS.compare, "So sánh");
  assert.equal(STAFF_NAV_LABELS.positions, "Vị trí tuyển dụng");
  assert.equal(STAFF_NAV_LABELS.reports, "Báo cáo");
  assert.equal(STAFF_NAV_LABELS.support, "Tin nhắn");
  assert.equal(STAFF_NAV_LABELS.announcements, "Thông báo chung");
});

function defaultShellProps(overrides = {}) {
  return {
    route: "overview",
    sidebarPinned: false,
    onToggleSidebarPin: () => {},
    contentWidth: "standard",
    theme: "light",
    onToggleTheme: () => {},
    onNavigate: () => {},
    onLogout: () => {},
    account: "Nguyễn Lan",
    role: "Quản trị",
    connection: "OK",
    notice: null,
    navGroups: buildNavGroups(["support.read", "announcement.read"], {
      unassessedCount: 0,
      unreadSupportMessages: 0,
      unreadAnnouncements: 0,
    }),
    ...overrides,
  };
}

test("AppShell renders separate unread badges with 99+ cap, logo/account navigation, and logout dialog auto-close", async () => {
  const navigated = [];
  let logoutCalls = 0;
  const navGroups = buildNavGroups(["support.read", "announcement.read"], {
    unassessedCount: 6,
    unreadSupportMessages: 4,
    unreadAnnouncements: 120,
  });
  const baseProps = defaultShellProps({
    route: "screening",
    sidebarPinned: true,
    breadcrumbTrail: buildBreadcrumbTrail({
      page: "screening",
      hasReviewDetail: false,
      hasCandidateDetail: false,
      hasScreeningRun: true,
      labels: STAFF_NAV_LABELS,
    }),
    onNavigate: (next) => {
      navigated.push(next);
    },
    onLogout: () => {
      logoutCalls += 1;
    },
    role: "Nhân viên tuyển dụng",
    connection: "Dữ liệu lưu trên máy này",
    notice: "Chỉ dùng dữ liệu tổng hợp",
    navGroups,
    children: HarnessReact.createElement("div", null, "workspace"),
  });

  const view = mount(AppShell, baseProps);
  try {
    // screening highlights positions.
    const positionsBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Vị trí tuyển dụng"),
    );
    assert.equal(positionsBtn?.props["aria-current"], "page");

    // Separate badges for Tin nhắn (4) and Thông báo chung (99+ / 120 chưa đọc).
    const supportBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Tin nhắn"),
    );
    const announcementBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Thông báo chung"),
    );
    assert.ok(supportBtn?.text().includes("4"));
    assert.ok(supportBtn?.text().includes(", 4 chưa đọc"));
    assert.ok(announcementBtn?.text().includes("99+"));
    assert.ok(announcementBtn?.text().includes(", 120 chưa đọc"));
    assert.ok(!announcementBtn?.text().includes("120,"));

    // Logo navigates to overview; account footer button navigates to settings.
    const logoBtn = view.find(
      (n) => n.type === "button" && n.text().includes("CV Manager"),
    );
    assert.ok(logoBtn);
    logoBtn.props.onClick();
    assert.equal(navigated.at(-1), "overview");

    const accountBtn = view.find(
      (n) => n.props["data-slot"] === "sidebar-account-button",
    );
    assert.ok(accountBtn);
    accountBtn.props.onClick();
    assert.equal(navigated.at(-1), "settings");

    // Logout button opens confirmation AlertDialog; session ending auto-closes it.
    const logoutBtn = view.find(
      (n) => n.type === "button" && n.props["aria-label"] === "Đăng xuất",
    );
    assert.ok(logoutBtn);
    logoutBtn.props.onClick();
    await view.flush();
    const alertDialog = view.find((n) => n.props.role === "alertdialog");
    assert.ok(alertDialog);
    assert.ok("data-cv-screen" in alertDialog.props);
    assert.equal(logoutCalls, 0);

    // Session ends -> route="login" closes the dialog and keeps it closed after re-login.
    view.rerender({ ...baseProps, route: "login", account: null });
    assert.equal(
      view.find((n) => n.props.role === "alertdialog"),
      null,
    );
    view.rerender(baseProps);
    assert.equal(
      view.find((n) => n.props.role === "alertdialog"),
      null,
    );

    // profile highlights candidates.
    view.rerender({ ...baseProps, route: "profile" });
    const candidatesBtn = view.find(
      (n) => n.type === "button" && n.text().includes("Ứng viên"),
    );
    assert.equal(candidatesBtn?.props["aria-current"], "page");
  } finally {
    view.unmount();
  }
});

test("Ctrl+K opens quick search, Esc closes it, and closing aborts in-flight fetch while keeping quick routes", async () => {
  const signals = [];
  let hits = [];
  let loading = false;
  let activeAbort = null;
  let closeCount = 0;

  const session = fakeSession((_apiPath, options) => {
    signals.push(options.signal);
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => {
        reject(new DOMException("Aborted", "AbortError"));
      });
    });
  });

  function HarnessShell() {
    const [searchHits, setSearchHits] = HarnessReact.useState(hits);
    const [searchLoading, setSearchLoading] = HarnessReact.useState(loading);
    return HarnessReact.createElement(
      AppShell,
      defaultShellProps({
        searchHits,
        searchLoading,
        onOpenSearch: () => {
          activeAbort?.abort();
          const controller = new AbortController();
          activeAbort = controller;
          loading = true;
          setSearchLoading(true);
          void fetchQuickSearchHits(
            session,
            controller.signal,
            () => controller.signal.aborted,
            false,
            {
              openCandidate: () => {},
              openPosition: () => {},
              openCompany: () => {},
              openReview: () => {},
            },
          ).then((result) => {
            if (result !== null) {
              hits = result.hits;
              setSearchHits(result.hits);
            }
          });
        },
        onCloseSearch: () => {
          closeCount += 1;
          activeAbort?.abort();
          activeAbort = null;
          loading = false;
          hits = [];
          setSearchLoading(false);
          setSearchHits([]);
        },
      }),
      HarnessReact.createElement("div", null, "body"),
    );
  }

  const view = mount(HarnessShell, {});
  try {
    // Before opening Ctrl+K: zero API calls!
    assert.equal(signals.length, 0);
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );

    // Press Ctrl+K -> opens dialog and starts lazy fetch.
    let prevented = false;
    window.dispatchEvent({
      type: "keydown",
      key: "k",
      ctrlKey: true,
      metaKey: false,
      preventDefault: () => {
        prevented = true;
      },
    });
    await view.flush();
    assert.equal(prevented, true);
    const dialog = view.find((n) => n.props.role === "dialog");
    assert.ok(dialog, "Ctrl+K must open quick search dialog");
    assert.ok(
      "data-cv-screen" in dialog.props,
      "Quick search dialog must carry data-cv-screen",
    );
    assert.ok(
      signals.length >= 1,
      "Opening quick search must trigger lazy API requests",
    );
    assert.equal(signals[0].aborted, false);
    // Quick route buttons remain available while loading / on error.
    assert.ok(
      dialog.text().includes("Vị trí tuyển dụng"),
      "Quick routes must stay visible in quick search",
    );

    // Press Escape -> closes dialog, invokes onCloseSearch, aborts in-flight fetch, clears results.
    window.dispatchEvent({
      type: "keydown",
      key: "Escape",
      preventDefault: () => {},
    });
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
      "Escape must close quick search dialog",
    );
    assert.equal(closeCount, 1);
    assert.equal(
      signals.every((sig) => sig.aborted),
      true,
      "Closing quick search must abort all in-flight API requests",
    );
    assert.deepEqual(hits, []);
  } finally {
    view.unmount();
  }
});

test("fetchQuickSearchHits masks real candidate names and contacts under blind scoring and survives network errors", async () => {
  const session = fakeSession(async (apiPath) => {
    if (apiPath === "/staff/v1/companies") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [
            {
              id: "comp-1",
              name: "Công ty Alpha",
              office_location: "Hà Nội",
              contact_email: null,
            },
          ],
          next_after: null,
        },
      };
    }
    if (apiPath === "/staff/v1/candidates") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [
            {
              id: "cand-secret-1",
              display_name: "Nguyễn Văn Ẩn Danh",
              email: "andanh@example.com",
              phone: "0909123456",
            },
          ],
          next_after: null,
        },
      };
    }
    if (apiPath === "/staff/v1/reports/applications") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [
            {
              application_id: "app-blind-42",
              candidate_id: "cand-secret-2",
              candidate_name: "Trần Thị Bí Mật",
              company_id: "comp-1",
              company_name: "Công ty Alpha",
              position_id: "pos-1",
              position_title: "Kỹ sư kiểm thử",
              stage: "evaluating",
              stage_label: "Đang đánh giá",
              score_group: "insufficient",
              assessment: null,
              ai_job_state: null,
              rubric_version: 1,
              application_revision: 1,
            },
          ],
          next_after: null,
        },
      };
    }
    if (apiPath === "/staff/v1/companies/{company_id}/positions") {
      return {
        response: { ok: true, status: 200 },
        data: {
          items: [
            { id: "pos-1", company_id: "comp-1", title: "Kỹ sư kiểm thử" },
          ],
          next_after: null,
        },
      };
    }
    return { response: { ok: false, status: 404 }, error: {} };
  });

  const opened = [];
  const nav = {
    openCandidate: () => {},
    openPosition: (...target) => {
      opened.push(target);
    },
    openCompany: () => {},
    openReview: () => {},
  };

  // Blind scoring ON: real names, email, and phone must NEVER appear in any hit.
  const { hits: blindHits, failed: blindHitsFailed } =
    await fetchQuickSearchHits(
      session,
      new AbortController().signal,
      () => false,
      true,
      nav,
    );
  assert.ok(Array.isArray(blindHits) && blindHits.length >= 4);
  assert.equal(blindHitsFailed, false);
  for (const hit of blindHits) {
    for (const secret of [
      "Nguyễn Văn Ẩn Danh",
      "Trần Thị Bí Mật",
      "andanh@example.com",
      "0909123456",
    ]) {
      assert.equal(
        hit.title.includes(secret) || hit.subtitle.includes(secret),
        false,
        `Blind quick search leaked "${secret}" in hit ${hit.id}`,
      );
    }
  }
  const blindAppHit = blindHits.find((h) => h.id === "hit-app-app-blind-42");
  assert.equal(blindAppHit?.title, blindAlias("app-blind-42"));
  const blindCandHit = blindHits.find((h) => h.id === "hit-cand-cand-secret-1");
  assert.equal(blindCandHit?.title, blindAlias("cand-secret-1"));

  // Blind scoring OFF: real names appear normally.
  const { hits: openHits, failed: openHitsFailed } = await fetchQuickSearchHits(
    session,
    new AbortController().signal,
    () => false,
    false,
    nav,
  );
  assert.equal(openHitsFailed, false);
  assert.equal(
    openHits?.find((h) => h.id === "hit-app-app-blind-42")?.title,
    "Trần Thị Bí Mật",
  );
  assert.equal(
    openHits?.find((h) => h.id === "hit-cand-cand-secret-1")?.title,
    "Nguyễn Văn Ẩn Danh",
  );

  // A position hit names its company and itself, so the screen opens that position.
  for (const hit of openHits.filter((h) => h.id.startsWith("hit-pos-"))) {
    opened.length = 0;
    hit.onSelect();
    assert.equal(opened.length, 1);
    assert.equal(opened[0].length, 2);
    assert.equal(`hit-pos-${opened[0][1]}`, hit.id);
  }
  assert.ok(openHits.some((h) => h.id === "hit-pos-pos-1"));

  // A total outage never throws, so quick routes stay usable, and says it could not read.
  const brokenSession = fakeSession(async () => {
    throw new Error("NETWORK_DOWN");
  });
  const outage = await fetchQuickSearchHits(
    brokenSession,
    new AbortController().signal,
    () => false,
    false,
    nav,
  );
  assert.deepEqual(outage, { hits: [], failed: true });

  // A list the account may not read is absent, not broken.
  const forbidden = await fetchQuickSearchHits(
    fakeSession(async () => ({
      response: { ok: false, status: 403 },
      error: { code: "FORBIDDEN", message: "Không có quyền." },
    })),
    new AbortController().signal,
    () => false,
    false,
    nav,
  );
  assert.deepEqual(forbidden, { hits: [], failed: false });
});

test("typed text is searched on the server, and never by candidate name under blind scoring", async () => {
  const calls = [];
  const session = fakeSession(async (apiPath, options) => {
    calls.push([apiPath, options.params.query.q]);
    return {
      response: { ok: true, status: 200 },
      data: {
        items:
          apiPath === "/staff/v1/candidates"
            ? [{ id: "cand-99", display_name: "Đỗ Thị Xa", email: null }]
            : [],
        next_after: null,
      },
    };
  });
  const search = (blindOn) =>
    searchQuickHits(
      session,
      new AbortController().signal,
      () => false,
      blindOn,
      {
        openCandidate: () => {},
        openPosition: () => {},
        openCompany: () => {},
        openReview: () => {},
      },
      "Đỗ Thị",
    );
  const open = await search(false);
  assert.equal(open.failed, false);
  assert.deepEqual(
    open.hits.map((hit) => [hit.title, hit.matchedTerm]),
    [["Đỗ Thị Xa", "Đỗ Thị"]],
  );
  assert.ok(calls.every(([, q]) => q === "Đỗ Thị"));

  calls.length = 0;
  const blind = await search(true);
  assert.deepEqual(blind, { hits: [], failed: false });
  assert.deepEqual(
    calls.map(([apiPath]) => apiPath),
    ["/staff/v1/companies"],
  );
});

test("Ctrl+K leaves an open dialog alone, and a failed search says so", async () => {
  const press = () => {
    window.dispatchEvent({
      type: "keydown",
      key: "k",
      ctrlKey: true,
      metaKey: false,
      preventDefault: () => {},
    });
  };
  const view = mount(AppShell, defaultShellProps({ searchFailed: true }));
  const before = document.querySelector;
  try {
    document.querySelector = () => ({});
    press();
    await view.flush();
    assert.equal(
      view.find((n) => n.props.role === "dialog"),
      null,
    );
    document.querySelector = () => null;
    press();
    await view.flush();
    const dialog = view.find((n) => n.props.role === "dialog");
    assert.ok(dialog);
    assert.ok(dialog.text().includes("Chưa tải được đủ dữ liệu tìm nhanh."));
  } finally {
    document.querySelector = before;
    view.unmount();
  }
});

test("sidebar pin preference persists under the new key, defaults to unpinned, and ignores the old collapsed key", () => {
  const storage = createMemoryStorage({
    "cv-manager-sidebar-collapsed": "true",
  });
  assert.equal(SIDEBAR_PINNED_STORAGE_KEY, "cv-manager-sidebar-pinned");
  assert.equal(loadSidebarPinned(storage), false);

  saveSidebarPinned(true, storage);
  assert.equal(storage.getItem(SIDEBAR_PINNED_STORAGE_KEY), "true");
  assert.equal(loadSidebarPinned(storage), true);

  saveSidebarPinned(false, storage);
  assert.equal(storage.getItem(SIDEBAR_PINNED_STORAGE_KEY), "false");
  assert.equal(loadSidebarPinned(storage), false);
});

test("resolveContentWidth gives full width only to screening board and review detail, and AppShell toggles max-w-[1440px]", () => {
  assert.equal(
    resolveContentWidth({
      page: "screening",
      hasReviewDetail: false,
      hasScreeningRun: true,
    }),
    "full",
  );
  assert.equal(
    resolveContentWidth({
      page: "review",
      hasReviewDetail: true,
      hasScreeningRun: false,
    }),
    "full",
  );
  for (const args of [
    { page: "overview", hasReviewDetail: false, hasScreeningRun: false },
    { page: "positions", hasReviewDetail: false, hasScreeningRun: false },
    { page: "candidates", hasReviewDetail: false, hasScreeningRun: false },
    { page: "profile", hasReviewDetail: false, hasScreeningRun: false },
    { page: "companies", hasReviewDetail: false, hasScreeningRun: false },
    { page: "review", hasReviewDetail: false, hasScreeningRun: false },
    { page: "screening", hasReviewDetail: false, hasScreeningRun: false },
    { page: "compare", hasReviewDetail: false, hasScreeningRun: false },
    { page: "reports", hasReviewDetail: false, hasScreeningRun: false },
    { page: "support", hasReviewDetail: false, hasScreeningRun: false },
    { page: "announcements", hasReviewDetail: false, hasScreeningRun: false },
    { page: "settings", hasReviewDetail: false, hasScreeningRun: false },
  ]) {
    assert.equal(resolveContentWidth(args), "standard", JSON.stringify(args));
  }

  const view = mount(
    AppShell,
    defaultShellProps({
      contentWidth: "standard",
      children: HarnessReact.createElement("div", null, "body"),
    }),
  );
  try {
    const standardMain = view.find((n) => n.type === "main");
    assert.equal(standardMain?.props["data-content-width"], "standard");
    assert.ok(String(standardMain?.props.className).includes("max-w-[1440px]"));

    view.rerender(
      defaultShellProps({
        contentWidth: "full",
        children: HarnessReact.createElement("div", null, "body"),
      }),
    );
    const fullMain = view.find((n) => n.type === "main");
    assert.equal(fullMain?.props["data-content-width"], "full");
    assert.equal(
      String(fullMain?.props.className).includes("max-w-[1440px]"),
      false,
    );
  } finally {
    view.unmount();
  }
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The shell with a menu whose pin is kept in `storage`, as main.tsx keeps it. */
function mountSidebar(storage = createMemoryStorage()) {
  function Shell() {
    const [pinned, setPinned] = HarnessReact.useState(() =>
      loadSidebarPinned(storage),
    );
    return HarnessReact.createElement(
      AppShell,
      defaultShellProps({
        sidebarPinned: pinned,
        onToggleSidebarPin: () => {
          saveSidebarPinned(!pinned, storage);
          setPinned(!pinned);
        },
        navGroups: buildNavGroups([], { unassessedCount: 7 }),
      }),
    );
  }
  const view = mount(Shell, {});
  const slot = (name) => view.find((n) => n.props["data-slot"] === name);
  const aside = () => slot("desktop-sidebar");
  return {
    view,
    aside,
    rail: () => slot("sidebar-rail"),
    pinButton: () => slot("sidebar-pin-button"),
    at: () => aside().props["data-sidebar-state"],
    item: (name) =>
      aside().find(
        (n) =>
          n.type === "button" &&
          (n.props["aria-label"] === name || n.text() === name),
      ),
    async tabTo(target) {
      target.focus({ focusVisible: true });
      aside().props.onFocus({ target });
      await view.waitFor(
        () => aside().props["data-sidebar-state"] === "overlay",
      );
    },
  };
}

test("the menu is a rail that opens over the page under the pointer and closes when it leaves", async () => {
  const { aside, rail, pinButton, item, at, view } = mountSidebar();
  try {
    assert.equal(at(), "compact");
    assert.match(rail().props.className, /\bw-20\b/u);
    assert.equal(pinButton(), null);
    // The rail still says how many applications wait for a score.
    const scoring = item("Chấm điểm, 7 hồ sơ chưa chấm");
    assert.equal(
      scoring
        .find((n) => n.props["data-slot"] === "sidebar-compact-badge")
        .text(),
      "7",
    );

    // A pointer on its way elsewhere opens nothing.
    aside().props.onPointerEnter({ pointerType: "mouse" });
    await wait(40);
    aside().props.onPointerLeave({ currentTarget: aside() });
    await wait(300);
    await view.flush();
    assert.equal(at(), "compact");

    // Neither does a finger: a touch goes straight to the item.
    aside().props.onPointerEnter({ pointerType: "touch" });
    await wait(300);
    await view.flush();
    assert.equal(at(), "compact");

    aside().props.onPointerEnter({ pointerType: "mouse" });
    await view.waitFor(() => at() === "overlay");
    assert.match(aside().props.className, /\bw-60\b/u);
    assert.match(
      rail().props.className,
      /\bw-20\b/u,
      "the page keeps its width",
    );
    assert.equal(pinButton().props["aria-label"], "Ghim menu");

    // A clicked item keeps the focus, and the menu still closes behind the pointer.
    item("Ứng viên").focus();
    aside().props.onPointerLeave({ currentTarget: aside() });
    await view.waitFor(() => at() === "compact");
  } finally {
    view.unmount();
  }
});

test("the keyboard opens the menu, holds it open, and Esc closes it", async () => {
  const { aside, pinButton, item, at, tabTo, view } = mountSidebar();
  try {
    await tabTo(item("Ứng viên"));
    assert.equal(at(), "overlay");
    // The pointer leaving does not close it under a keyboard user.
    aside().props.onPointerLeave({ currentTarget: aside() });
    await wait(300);
    await view.flush();
    assert.equal(at(), "overlay");
    // Moving on inside the menu keeps it, moving out closes it.
    aside().props.onBlur({
      currentTarget: aside(),
      relatedTarget: pinButton(),
    });
    await wait(20);
    await view.flush();
    assert.equal(at(), "overlay");
    aside().props.onBlur({ currentTarget: aside(), relatedTarget: null });
    await view.waitFor(() => at() === "compact");

    // Esc leaves the menu to an open dialog; otherwise it closes it, back on the page.
    await tabTo(item("Ứng viên"));
    pinButton().focus({ focusVisible: true });
    const querySelector = document.querySelector;
    document.querySelector = () => ({});
    window.dispatchEvent({ type: "keydown", key: "Escape" });
    document.querySelector = querySelector;
    await view.flush();
    assert.equal(at(), "overlay");
    const pages = [];
    const getElementById = document.getElementById;
    document.getElementById = (id) => ({ focus: () => pages.push(id) });
    window.dispatchEvent({ type: "keydown", key: "Escape" });
    document.getElementById = getElementById;
    await view.flush();
    assert.equal(at(), "compact");
    assert.deepEqual(pages, ["workspace-main"]);
  } finally {
    view.unmount();
  }
});

test("a pinned menu stays open at its full width, now and next time", async () => {
  const storage = createMemoryStorage();
  const { aside, rail, pinButton, item, at, tabTo, view } =
    mountSidebar(storage);
  try {
    await tabTo(item("Ứng viên"));
    pinButton().props.onClick();
    await view.flush();
    assert.equal(at(), "pinned");
    assert.match(rail().props.className, /\bw-60\b/u);
    assert.equal(pinButton().props["aria-label"], "Bỏ ghim menu");
    assert.equal(pinButton().props["aria-pressed"], true);
    aside().props.onPointerLeave({ currentTarget: aside() });
    await wait(300);
    await view.flush();
    assert.equal(at(), "pinned");
  } finally {
    view.unmount();
  }
  const next = mountSidebar(storage);
  assert.equal(next.at(), "pinned");
  next.view.unmount();
});

test("the mark of the current screen follows its item through both widths", async () => {
  const indicatorView = mount(
    AppShell,
    defaultShellProps({ route: "companies", sidebarPinned: false }),
  );
  try {
    const desktopAside = indicatorView.find(
      (n) => n.props["data-slot"] === "desktop-sidebar",
    );
    const indicator = desktopAside.find(
      (n) => n.props["data-slot"] === "sidebar-active-indicator",
    );
    const navContainer = indicator.parent;
    navContainer.offsetHeight = 500;
    const companiesBtn = desktopAside.find(
      (n) => n.type === "button" && n.props["aria-label"] === "Công ty",
    );
    const groupBox = companiesBtn.parent.parent.parent;
    groupBox.offsetParent = navContainer;
    groupBox.offsetTop = 300;
    groupBox.clientTop = 1;
    companiesBtn.offsetParent = groupBox;
    companiesBtn.offsetTop = 12;
    companiesBtn.offsetHeight = 48;

    window.dispatchEvent({ type: "resize" });
    await indicatorView.flush();
    assert.equal(indicator.props.style.transform, "translate3d(0, 313px, 0)");
    assert.equal(indicator.props.style.height, "48px");

    companiesBtn.offsetTop = 30;
    companiesBtn.offsetHeight = 44;
    indicatorView.rerender(
      defaultShellProps({ route: "companies", sidebarPinned: true }),
    );
    await indicatorView.flush();
    assert.equal(indicator.props.style.transform, "translate3d(0, 331px, 0)");
    assert.equal(indicator.props.style.height, "44px");
  } finally {
    indicatorView.unmount();
  }
});

test("F11 switches full screen once per press and says how to leave it", async () => {
  const saved = globalThis.__TAURI__;
  const calls = [];
  let prevented = 0;
  const press = (repeat = false) => {
    window.dispatchEvent({
      type: "keydown",
      key: "F11",
      repeat,
      preventDefault: () => (prevented += 1),
    });
  };
  const view = mount(FullscreenShortcut, {});
  const hint = () => view.find((n) => n.props.role === "status").text();
  try {
    // Outside the desktop shell F11 stays the browser's.
    delete globalThis.__TAURI__;
    press();
    await view.flush();
    assert.deepEqual([prevented, hint()], [0, ""]);

    globalThis.__TAURI__ = {
      core: {
        invoke: async (command) => {
          calls.push(command);
          return calls.length % 2 === 1;
        },
      },
      event: { listen: async () => () => {} },
    };
    press();
    press(true);
    press(true);
    await view.waitFor(() => hint() === FULLSCREEN_EXIT_HINT);
    assert.deepEqual(calls, ["toggle_fullscreen"]);
    assert.equal(prevented, 3);
    press();
    await view.waitFor(() => hint() === "");
    assert.equal(calls.length, 2);
  } finally {
    view.unmount();
    if (saved === undefined) delete globalThis.__TAURI__;
    else globalThis.__TAURI__ = saved;
  }
});

test("data-cv-screen is set on shell chrome only and NEVER on <main> or any ancestor of <main>", () => {
  for (const scenario of [
    { name: "signed-in", route: "overview", account: "Nguyễn Lan" },
    { name: "login", route: "login", account: null },
  ]) {
    const view = mount(
      AppShell,
      defaultShellProps({
        route: scenario.route,
        account: scenario.account,
        children: HarnessReact.createElement("div", null, "content"),
      }),
    );
    try {
      const pathToMain = findPathTo(view.tree(), (n) => n.type === "main");
      assert.ok(pathToMain, `${scenario.name}: <main> landmark must exist`);
      const mainNode = pathToMain.at(-1);
      assert.equal(mainNode.props.id, "workspace-main");
      assert.equal(mainNode.props.tabIndex, -1);

      for (const ancestorOrMain of pathToMain) {
        assert.equal(
          "data-cv-screen" in ancestorOrMain.props,
          false,
          `${scenario.name}: neither <main> nor its ancestor <${ancestorOrMain.type}> may carry data-cv-screen`,
        );
      }

      const header = view.find((n) => n.type === "header");
      assert.ok(
        header && "data-cv-screen" in header.props,
        `${scenario.name}: <header> must carry data-cv-screen`,
      );

      if (scenario.route === "overview") {
        const aside = view.find((n) => n.type === "aside");
        assert.ok(
          aside && "data-cv-screen" in aside.props,
          "signed-in <aside> must carry data-cv-screen",
        );
        const legacyBridge = mainNode.children.find(
          (child) =>
            child &&
            typeof child === "object" &&
            typeof child.props?.className === "string" &&
            child.props.className.includes("new-workspace") &&
            child.props.className.includes("live-workspace"),
        );
        assert.ok(
          legacyBridge,
          "signed-in <main> must keep inner .new-workspace.live-workspace wrapper for legacy screens",
        );
      }
    } finally {
      view.unmount();
    }
  }
});

test("Light/Dark toggle persists and applies via presentation.ts", async () => {
  const storage = createMemoryStorage();
  const classes = new Set();
  const fakeDoc = {
    documentElement: {
      classList: {
        toggle: (name, force) => {
          if (force) classes.add(name);
          else classes.delete(name);
          return force;
        },
      },
      dataset: {},
      style: { colorScheme: "" },
    },
  };
  const defaults = defaultDisplayPreferences("reference");
  let prefs = loadDisplayPreferences(storage, defaults);
  let effective = applyDisplayPreferences(prefs, fakeDoc, null);
  assert.equal(effective, "light");
  assert.equal(classes.has("dark"), false);

  function ThemeShell() {
    const [theme, setTheme] = HarnessReact.useState(effective);
    return HarnessReact.createElement(
      AppShell,
      defaultShellProps({
        theme,
        onToggleTheme: () => {
          const nextTheme = theme === "dark" ? "light" : "dark";
          prefs = { ...prefs, theme: nextTheme };
          saveDisplayPreferences(prefs, storage);
          effective = applyDisplayPreferences(prefs, fakeDoc, null);
          setTheme(effective);
        },
      }),
      HarnessReact.createElement("div", null, "workspace"),
    );
  }

  const view = mount(ThemeShell, {});
  try {
    const toDarkBtn = view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Chuyển sang chế độ Tối",
    );
    assert.ok(toDarkBtn);
    toDarkBtn.props.onClick();
    await view.flush();

    assert.equal(classes.has("dark"), true);
    assert.equal(fakeDoc.documentElement.dataset.theme, "dark");
    assert.equal(fakeDoc.documentElement.style.colorScheme, "dark");
    assert.equal(
      JSON.parse(storage.getItem(DISPLAY_PREFERENCES_STORAGE_KEY)).theme,
      "dark",
    );
    assert.equal(loadDisplayPreferences(storage, defaults).theme, "dark");

    const toLightBtn = view.find(
      (n) =>
        n.type === "button" &&
        n.props["aria-label"] === "Chuyển sang chế độ Sáng",
    );
    assert.ok(toLightBtn);
    toLightBtn.props.onClick();
    await view.flush();

    assert.equal(classes.has("dark"), false);
    assert.equal(fakeDoc.documentElement.dataset.theme, "light");
    assert.equal(loadDisplayPreferences(storage, defaults).theme, "light");
  } finally {
    view.unmount();
  }
});

/** Resolves the selectors used by AppShell, QuickSearchDialog, and UnsavedDraftProvider against the mounted tree. */
function queryShellTree(view, selector) {
  if (selector.includes("cv-dialog-content")) {
    return view.find(
      (n) =>
        (n.props["data-slot"] === "cv-dialog-content" ||
          n.props["data-slot"] === "cv-alert-dialog-content" ||
          n.props["data-slot"] === "cv-sheet-content") &&
        n.props["data-state"] === "open",
    );
  }
  if (selector === "#workspace-main h1" || selector === "main h1") {
    const main = view.find(
      (n) =>
        n.type === "main" &&
        (selector === "main h1" || n.props.id === "workspace-main"),
    );
    if (!main) return null;
    const pathToH1 = findPathTo(main.children, (n) => n.type === "h1");
    return pathToH1 ? pathToH1.at(-1) : null;
  }
  return null;
}

/** The shell around one screen that can hold a draft, routed by the address bar. */
function mountGuardedShell() {
  const opened = [];
  let openRoute = () => {};
  let replaceRoute = () => {};
  const routeOf = (hash) => hash.replace(/^#/u, "") || "overview";
  function Screen({ dirty }) {
    useRegisterUnsavedDraft(dirty);
    return null;
  }
  function Shell({ dirty }) {
    const { route, open, replace } = useGuardedRoute(routeOf);
    openRoute = open;
    replaceRoute = replace;
    return HarnessReact.createElement(
      AppShell,
      defaultShellProps({
        route: route.split("/")[0],
        sidebarPinned: true,
        onNavigate: (next) => {
          open(next);
        },
        searchHits: [
          {
            id: "hit-pos-1",
            title: "Kỹ sư Backend",
            subtitle: "Công ty Alpha",
            group: "Vị trí",
            onSelect: () => {
              open("positions/comp-1", () => {
                opened.push("pos-1");
              });
            },
          },
        ],
      }),
      HarnessReact.createElement(
        "h1",
        { key: route, tabIndex: -1, "data-testid": "heading" },
        route,
      ),
      HarnessReact.createElement("span", { "data-testid": "route" }, route),
      route.startsWith("review/") &&
        HarnessReact.createElement(
          "a",
          {
            href: "#candidates/cand-2",
            "data-testid": "review-candidate-link",
          },
          HarnessReact.createElement("span", null, "Hồ sơ ứng viên"),
        ),
      route.startsWith("review/") &&
        HarnessReact.createElement(Screen, { dirty }),
    );
  }
  const view = mount(
    ({ dirty }) =>
      HarnessReact.createElement(
        UnsavedDraftProvider,
        null,
        HarnessReact.createElement(Shell, { dirty }),
      ),
    { dirty: false },
  );
  return {
    view,
    opened,
    route: () => view.find((n) => n.props["data-testid"] === "route").text(),
    heading: () => view.find((n) => n.props["data-testid"] === "heading"),
    dialogs: () => view.findAll((n) => n.props.role === "dialog"),
    async press(label) {
      const button = view.find(
        (n) => n.type === "button" && n.text().trim() === label,
      );
      assert.ok(button, label);
      button.props.onClick();
      await view.flush();
    },
    async activate(label) {
      const button = view.find(
        (n) => n.type === "button" && n.text().trim() === label,
      );
      assert.ok(button, label);
      button.focus();
      button.props.onClick();
      await view.flush();
      return button;
    },
    async clickLink(href, { nested = false } = {}) {
      const link = view.find((n) => n.type === "a" && n.props.href === href);
      assert.ok(link, href);
      const target = nested ? link.children[0] : link;
      let prevented = false;
      window.dispatchEvent({
        type: "click",
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        target,
        get defaultPrevented() {
          return prevented;
        },
        preventDefault() {
          prevented = true;
        },
      });
      if (!prevented) {
        window.location.hash = href;
      }
      await view.flush();
      return prevented;
    },
    async follow(hash) {
      window.location.hash = hash;
      await view.flush();
    },
    async open(next) {
      openRoute(next);
      await view.flush();
    },
    async replace(next) {
      replaceRoute(next);
      await view.flush();
    },
    async back() {
      window.history.back();
      await view.flush();
    },
    async forward() {
      window.history.forward();
      await view.flush();
    },
    async go(delta) {
      window.history.go(delta);
      await view.flush();
    },
  };
}

test("Every way out of a screen with an unsaved draft asks first, in one dialog", async () => {
  const shell = mountGuardedShell();
  const { view, opened, route, dialogs, press, follow } = shell;
  const stayed = () => {
    assert.equal(dialogs().length, 0);
    assert.equal(route(), "review/app-1");
    assert.equal(window.location.hash, "#review/app-1");
  };
  const asked = () => {
    assert.equal(dialogs().length, 1);
    assert.match(dialogs()[0].text(), /Bản nháp đánh giá chưa lưu/u);
    assert.equal(route(), "review/app-1");
    // The address stays the open screen's, whichever way out was tried.
    assert.equal(window.location.hash, "#review/app-1");
  };
  try {
    await follow("#review/app-1");
    assert.equal(route(), "review/app-1");
    view.rerender({ dirty: true });
    await view.flush();

    // The sidebar.
    await press("Báo cáo");
    asked();
    await press("Ở lại tiếp tục chấm");
    stayed();

    // The breadcrumb, refused with Escape.
    await press("Trang chủ");
    asked();
    const key = (name, ctrlKey = false) => {
      window.dispatchEvent({
        type: "keydown",
        key: name,
        ctrlKey,
        metaKey: false,
        preventDefault: () => {},
      });
      return view.flush();
    };
    await key("Escape");
    stayed();

    // Quick search: what the result opens waits for the answer too.
    await key("k", true);
    view
      .find(
        (n) => n.props.role === "option" && n.text().includes("Kỹ sư Backend"),
      )
      .props.onClick();
    await view.flush();
    asked();
    await press("Ở lại tiếp tục chấm");
    stayed();
    assert.deepEqual(opened, []);

    // A link or a typed address.
    await follow("#candidates/cand-2");
    asked();
    await press("Ở lại tiếp tục chấm");
    stayed();

    // Agreeing goes there, once.
    await follow("#candidates/cand-2");
    asked();
    await press("Rời màn hình");
    await view.flush();
    assert.equal(route(), "candidates/cand-2");
    assert.equal(window.location.hash, "#candidates/cand-2");
    assert.equal(dialogs().length, 0);
  } finally {
    view.unmount();
  }
});

test("Without a draft every way out goes at once", async () => {
  const { view, opened, route, dialogs, press, follow } = mountGuardedShell();
  try {
    await follow("#review/app-1");
    await press("Báo cáo");
    assert.equal(route(), "reports");
    assert.equal(window.location.hash, "#reports");
    await follow("#review/app-1");
    assert.equal(route(), "review/app-1");
    assert.equal(dialogs().length, 0);
    assert.deepEqual(opened, []);
  } finally {
    view.unmount();
  }
});

test("The question closes by itself once there is nothing left to lose", async () => {
  function Draft({ dirty }) {
    useRegisterUnsavedDraft(dirty);
    return null;
  }
  let left = 0;
  function Leave() {
    const { confirmLeave } = useUnsavedDraft();
    return HarnessReact.createElement(
      "button",
      {
        type: "button",
        onClick: () => {
          confirmLeave(() => {
            left += 1;
          });
        },
      },
      "Rời đi",
    );
  }
  const view = mount(
    ({ screen, dirty }) =>
      HarnessReact.createElement(
        UnsavedDraftProvider,
        null,
        screen && HarnessReact.createElement(Draft, { dirty }),
        HarnessReact.createElement(Leave, null),
      ),
    { screen: true, dirty: true },
  );
  const leave = async () => {
    view
      .find((n) => n.type === "button" && n.text() === "Rời đi")
      .props.onClick();
    await view.flush();
  };
  const asking = () => view.find((n) => n.props.role === "dialog") !== null;
  try {
    await leave();
    assert.equal(asking(), true);
    // Saved, or the permission to write went.
    view.rerender({ screen: true, dirty: false });
    await view.flush();
    assert.equal(asking(), false);

    view.rerender({ screen: true, dirty: true });
    await leave();
    assert.equal(asking(), true);
    // The session ended: the screen is gone.
    view.rerender({ screen: false, dirty: true });
    await view.flush();
    assert.equal(asking(), false);
    assert.equal(left, 0);
    await leave();
    assert.equal(left, 1);
  } finally {
    view.unmount();
  }
});

test("R23: leaving an unsaved draft focuses the new screen heading instead of pulling focus back to the trigger", async () => {
  const { view, route, heading, dialogs, activate, follow } =
    mountGuardedShell();
  const previousQuery = document.querySelector;
  document.querySelector = (selector) => queryShellTree(view, selector);
  try {
    await follow("#review/app-1");
    view.rerender({ dirty: true });
    await view.flush();

    // Leaving from a sidebar button: onCloseAutoFocus prevents Radix from returning focus to it.
    const reviewHeading = heading();
    const reportsBtn = await activate("Báo cáo");
    assert.equal(dialogs().length, 1);
    assert.match(dialogs()[0].text(), /Bản nháp đánh giá chưa lưu/u);

    await activate("Rời màn hình");
    await view.flush();
    assert.equal(dialogs().length, 0);
    assert.equal(route(), "reports");
    assert.notEqual(heading(), reviewHeading);
    assert.equal(document.activeElement, heading());
    assert.notEqual(document.activeElement, reportsBtn);
    assert.equal(document.activeElement.text(), "reports");
    assert.equal(document.activeElement.isConnected, true);

    // Leaving via hashchange/link without an explicit focus callback also focuses the new heading.
    await follow("#review/app-1");
    view.rerender({ dirty: true });
    await view.flush();
    const secondReviewHeading = heading();
    await follow("#candidates/cand-2");
    assert.equal(dialogs().length, 1);
    await activate("Rời màn hình");
    await view.flush();
    assert.equal(dialogs().length, 0);
    assert.equal(route(), "candidates/cand-2");
    assert.notEqual(heading(), secondReviewHeading);
    assert.equal(document.activeElement, heading());
    assert.equal(document.activeElement.text(), "candidates/cand-2");
  } finally {
    document.querySelector = previousQuery;
    view.unmount();
  }
});

test("R23: staying returns focus to a connected opener, or to main h1 when opened from QuickSearchDialog", async () => {
  const { view, opened, route, heading, dialogs, activate, follow } =
    mountGuardedShell();
  const previousQuery = document.querySelector;
  document.querySelector = (selector) => queryShellTree(view, selector);
  const key = (name, ctrlKey = false) => {
    window.dispatchEvent({
      type: "keydown",
      key: name,
      ctrlKey,
      metaKey: false,
      preventDefault: () => {},
    });
    return view.flush();
  };
  try {
    await follow("#review/app-1");
    view.rerender({ dirty: true });
    await view.flush();

    // Staying from a live sidebar button puts focus back on that button.
    const reportsBtn = await activate("Báo cáo");
    assert.equal(dialogs().length, 1);
    await activate("Ở lại tiếp tục chấm");
    assert.equal(dialogs().length, 0);
    assert.equal(route(), "review/app-1");
    assert.equal(document.activeElement, reportsBtn);

    // Picking a QuickSearch hit while dirty: QuickSearch closes without stealing focus to h1
    // while the unsaved-draft dialog is open; staying then falls back to current main h1.
    await key("k", true);
    const option = view.find(
      (n) => n.props.role === "option" && n.text().includes("Kỹ sư Backend"),
    );
    assert.ok(option);
    option.focus();
    assert.equal(document.activeElement, option);
    option.props.onClick();
    await view.flush();

    assert.equal(dialogs().length, 1);
    assert.match(dialogs()[0].text(), /Bản nháp đánh giá chưa lưu/u);
    assert.equal(option.isConnected, false);
    assert.notEqual(
      document.activeElement,
      heading(),
      "QuickSearchDialog must not pull focus onto main h1 while the guard dialog is open",
    );

    await activate("Ở lại tiếp tục chấm");
    assert.equal(dialogs().length, 0);
    assert.equal(route(), "review/app-1");
    assert.deepEqual(opened, []);
    assert.equal(document.activeElement, heading());
    assert.equal(document.activeElement.isConnected, true);
    assert.equal(document.activeElement.text(), "review/app-1");

    // Picking a QuickSearch hit while dirty and leaving puts focus on the new screen's main h1.
    const beforeHeading = heading();
    await key("k", true);
    const leaveOption = view.find(
      (n) => n.props.role === "option" && n.text().includes("Kỹ sư Backend"),
    );
    assert.ok(leaveOption);
    leaveOption.focus();
    leaveOption.props.onClick();
    await view.flush();
    assert.equal(dialogs().length, 1);

    await activate("Rời màn hình");
    await view.flush();
    assert.equal(dialogs().length, 0);
    assert.equal(route(), "positions/comp-1");
    assert.deepEqual(opened, ["pos-1"]);
    assert.notEqual(heading(), beforeHeading);
    assert.equal(document.activeElement, heading());
    assert.equal(document.activeElement.isConnected, true);
    assert.equal(document.activeElement.text(), "positions/comp-1");

    // Without a draft: Escape restores focus to the trigger, and selecting a hit focuses main h1.
    view.rerender({ dirty: false });
    await view.flush();
    await follow("#review/app-1");
    reportsBtn.focus();
    await key("k", true);
    await key("Escape");
    assert.equal(dialogs().length, 0);
    assert.equal(document.activeElement, reportsBtn);

    await key("k", true);
    const cleanOption = view.find(
      (n) => n.props.role === "option" && n.text().includes("Kỹ sư Backend"),
    );
    assert.ok(cleanOption);
    cleanOption.focus();
    cleanOption.props.onClick();
    await view.flush();
    await view.flush();
    assert.equal(dialogs().length, 0);
    assert.equal(route(), "positions/comp-1");
    assert.equal(document.activeElement, heading());
    assert.equal(document.activeElement.text(), "positions/comp-1");

    // All 4 quick-search navigation handlers in desktop main.tsx pass focusHeading.
    const mainSource = readFileSync(
      path.resolve(import.meta.dirname, "../apps/desktop/src/main.tsx"),
      "utf8",
    );
    const navMatch =
      /useQuickSearch\(\{[\s\S]*?navigation:\s*\{([\s\S]*?)\n\s*\},\s*\n\s*\}\);/u.exec(
        mainSource,
      );
    assert.ok(
      navMatch,
      "useQuickSearch navigation block must exist in main.tsx",
    );
    const navBlock = navMatch[1];
    assert.match(
      navBlock,
      /openCandidate:\s*\(candidateId\)\s*=>\s*\{\s*go\(candidateHash\(candidateId\),\s*focusHeading\);/u,
    );
    assert.match(navBlock, /\bopenPosition,/u);
    assert.match(
      mainSource,
      /function openPosition\(\s*companyId: string,\s*positionId: string,?\s*\)\s*\{\s*go\(companyHash\("positions",\s*companyId\),\s*\(\)\s*=>\s*\{\s*setPositionRequest\(\{\s*companyId,\s*positionId\s*\}\);\s*focusHeading\(\);\s*\}\);/u,
    );
    assert.match(navBlock, /\bopenCompany: openCompanyRoute,/u);
    assert.match(
      mainSource,
      /function openCompanyRoute\(id: string \| null\)\s*\{\s*go\(companyHash\("companies",\s*id\),\s*focusHeading\);/u,
    );
    assert.match(
      navBlock,
      /openReview:\s*\(applicationId\)\s*=>\s*\{\s*go\(reviewHash\(applicationId\),\s*focusHeading\);/u,
    );
  } finally {
    document.querySelector = previousQuery;
    view.unmount();
  }
});

test("R24: refusing a Back navigation uses pushState so the previous history entry stays intact for Back after saving", async () => {
  const { view, route, dialogs, press, follow, replace, back } =
    mountGuardedShell();
  try {
    // History: [#overview, #review/app-1] (overview at index 0).
    await replace("overview");
    assert.equal(route(), "overview");
    assert.equal(window.location.hash, "#overview");
    const baseLength = window.history.length;

    await follow("#review/app-1");
    assert.equal(route(), "review/app-1");
    assert.equal(window.location.hash, "#review/app-1");
    assert.equal(window.history.length, baseLength + 1);

    view.rerender({ dirty: true });
    await view.flush();

    // Press Back while dirty: dialog opens and pushState restores #review/app-1 without overwriting #overview.
    await back();
    assert.equal(dialogs().length, 1);
    assert.match(dialogs()[0].text(), /Bản nháp đánh giá chưa lưu/u);
    assert.equal(route(), "review/app-1");
    assert.equal(window.location.hash, "#review/app-1");

    // Stay on the review screen, then mark the draft saved (dirty = false).
    await press("Ở lại tiếp tục chấm");
    assert.equal(dialogs().length, 0);
    assert.equal(route(), "review/app-1");
    assert.equal(window.location.hash, "#review/app-1");

    view.rerender({ dirty: false });
    await view.flush();

    // Pressing Back after saving returns cleanly to #overview.
    await back();
    assert.equal(dialogs().length, 0);
    assert.equal(route(), "overview");
    assert.equal(window.location.hash, "#overview");

    // Multi-step history: [#overview, #candidates, #review/app-1] preserves #candidates.
    await follow("#candidates");
    await follow("#review/app-1");
    view.rerender({ dirty: true });
    await view.flush();

    await back();
    assert.equal(dialogs().length, 1);
    assert.equal(window.location.hash, "#review/app-1");
    await press("Ở lại tiếp tục chấm");
    view.rerender({ dirty: false });
    await view.flush();

    await back();
    assert.equal(route(), "candidates");
    assert.equal(window.location.hash, "#candidates");
    await back();
    assert.equal(route(), "overview");
    assert.equal(window.location.hash, "#overview");

    // Pressing Back while dirty and choosing to leave navigates to the previous screen.
    await follow("#review/app-1");
    view.rerender({ dirty: true });
    await view.flush();
    await back();
    assert.equal(dialogs().length, 1);
    await press("Rời màn hình");
    await view.flush();
    assert.equal(dialogs().length, 0);
    assert.equal(route(), "overview");
    assert.equal(window.location.hash, "#overview");

    // replace() still replaces in-place without adding a history step.
    const lengthBeforeReplace = window.history.length;
    await replace("support/thread-1");
    assert.equal(window.history.length, lengthBeforeReplace);
    assert.equal(route(), "support/thread-1");
    assert.equal(window.location.hash, "#support/thread-1");
  } finally {
    view.unmount();
  }
});

test("khung-3: Back, Forward, branched history, hash links, and address edits keep history intact on Stay and Leave", async () => {
  // 1. Back from [#companies, #overview, ->#review/app-1] + Leave, then Back again reaches #companies (no loop).
  {
    const { view, route, dialogs, press, follow, replace, back } =
      mountGuardedShell();
    try {
      await replace("companies");
      await follow("#overview");
      await follow("#review/app-1");
      view.rerender({ dirty: true });
      await view.flush();

      await back();
      assert.equal(dialogs().length, 1);
      assert.equal(route(), "review/app-1");
      assert.equal(window.location.hash, "#review/app-1");

      await press("Rời màn hình");
      await view.flush();
      assert.equal(dialogs().length, 0);
      assert.equal(route(), "overview");
      assert.equal(window.location.hash, "#overview");

      await back();
      assert.equal(dialogs().length, 0);
      assert.equal(route(), "companies");
      assert.equal(window.location.hash, "#companies");
    } finally {
      view.unmount();
    }
  }

  // 2. Branched history (#companies -> #overview -> #reports -> back -> #review/app-1) + Back + Stay -> clean Back chain.
  {
    const { view, route, dialogs, press, follow, replace, back } =
      mountGuardedShell();
    try {
      await replace("companies");
      await follow("#overview");
      await follow("#reports");
      await back();
      assert.equal(route(), "overview");
      await follow("#review/app-1");
      view.rerender({ dirty: true });
      await view.flush();

      await back();
      assert.equal(dialogs().length, 1);
      await press("Ở lại tiếp tục chấm");
      assert.equal(dialogs().length, 0);
      assert.equal(route(), "review/app-1");
      assert.equal(window.location.hash, "#review/app-1");

      view.rerender({ dirty: false });
      await view.flush();
      await back();
      assert.equal(route(), "overview");
      assert.equal(window.location.hash, "#overview");
      await back();
      assert.equal(route(), "companies");
      assert.equal(window.location.hash, "#companies");
    } finally {
      view.unmount();
    }
  }

  // 3. Forward from [#overview, ->#review/app-1, #candidates] + Stay keeps Forward and Back intact; Forward + Leave moves cleanly.
  {
    const { view, route, dialogs, press, follow, replace, back, forward } =
      mountGuardedShell();
    try {
      await replace("overview");
      await follow("#review/app-1");
      await follow("#candidates");
      await back();
      assert.equal(route(), "review/app-1");
      view.rerender({ dirty: true });
      await view.flush();

      await forward();
      assert.equal(dialogs().length, 1);
      assert.equal(route(), "review/app-1");
      assert.equal(window.location.hash, "#review/app-1");

      await press("Ở lại tiếp tục chấm");
      assert.equal(dialogs().length, 0);
      assert.equal(route(), "review/app-1");
      assert.equal(window.location.hash, "#review/app-1");

      view.rerender({ dirty: false });
      await view.flush();
      await forward();
      assert.equal(route(), "candidates");
      assert.equal(window.location.hash, "#candidates");
      await back();
      assert.equal(route(), "review/app-1");
      await back();
      assert.equal(route(), "overview");

      // Forward + Leave moves to #candidates without looping on Back.
      await forward();
      assert.equal(route(), "review/app-1");
      view.rerender({ dirty: true });
      await view.flush();
      await forward();
      assert.equal(dialogs().length, 1);
      await press("Rời màn hình");
      await view.flush();
      assert.equal(route(), "candidates");
      assert.equal(window.location.hash, "#candidates");
      await back();
      assert.equal(route(), "review/app-1");
    } finally {
      view.unmount();
    }
  }

  // 4. Hash link click and direct address bar edit while dirty: Stay keeps Back/Forward clean, Leave navigates cleanly.
  {
    const {
      view,
      route,
      dialogs,
      press,
      clickLink,
      follow,
      replace,
      back,
      forward,
    } = mountGuardedShell();
    try {
      await replace("overview");
      await follow("#review/app-1");
      await follow("#reports");
      await back();
      assert.equal(route(), "review/app-1");
      view.rerender({ dirty: true });
      await view.flush();

      // Clicking nested child inside <a href="#candidates/cand-2"> + Stay preserves Forward (#reports) and Back (#overview).
      const prevented = await clickLink("#candidates/cand-2", { nested: true });
      assert.equal(prevented, true);
      assert.equal(dialogs().length, 1);
      assert.equal(route(), "review/app-1");
      assert.equal(window.location.hash, "#review/app-1");

      await press("Ở lại tiếp tục chấm");
      assert.equal(dialogs().length, 0);
      view.rerender({ dirty: false });
      await view.flush();

      await forward();
      assert.equal(route(), "reports");
      await back();
      assert.equal(route(), "review/app-1");
      await back();
      assert.equal(route(), "overview");

      // Clicking hash link + Leave navigates to #candidates/cand-2 and Back returns to #review/app-1.
      await forward();
      assert.equal(route(), "review/app-1");
      view.rerender({ dirty: true });
      await view.flush();
      assert.equal(await clickLink("#candidates/cand-2"), true);
      assert.equal(dialogs().length, 1);
      await press("Rời màn hình");
      await view.flush();
      assert.equal(route(), "candidates/cand-2");
      assert.equal(window.location.hash, "#candidates/cand-2");
      await back();
      assert.equal(route(), "review/app-1");

      // Direct address edit while dirty + Stay keeps Back pointing to #overview (not #candidates/cand-2).
      view.rerender({ dirty: true });
      await view.flush();
      await follow("#candidates/cand-2");
      assert.equal(dialogs().length, 1);
      assert.equal(window.location.hash, "#review/app-1");
      await press("Ở lại tiếp tục chấm");
      view.rerender({ dirty: false });
      await view.flush();
      await back();
      assert.equal(route(), "overview");
      assert.equal(window.location.hash, "#overview");

      // Direct address edit while dirty + Leave goes to #candidates/cand-2 cleanly.
      await forward();
      assert.equal(route(), "review/app-1");
      view.rerender({ dirty: true });
      await view.flush();
      await follow("#candidates/cand-2");
      assert.equal(dialogs().length, 1);
      await press("Rời màn hình");
      await view.flush();
      assert.equal(route(), "candidates/cand-2");
      assert.equal(window.location.hash, "#candidates/cand-2");
      await back();
      assert.equal(route(), "review/app-1");
    } finally {
      view.unmount();
    }
  }
});

test("2/cham-7: same-hash popstate (Back after replace or non-adjacent jump) keeps history position synced when blocking dirty leave", async () => {
  // (a) Logout-like flow via open() and via follow(): "" -> #review -> replace("") -> Back (same hash "") -> #review/app-1 -> dirty -> Back.
  for (const mode of ["open", "follow"]) {
    const { view, route, dialogs, press, open, follow, replace, back } =
      mountGuardedShell();
    try {
      assert.equal(route(), "overview");
      assert.equal(window.location.hash, "");
      await open("review");
      assert.equal(route(), "review");
      assert.equal(window.location.hash, "#review");

      await replace("");
      assert.equal(route(), "overview");
      assert.equal(window.location.hash, "");

      // Back to Entry 0 with the same hash "" fires popstate without hashchange.
      await back();
      assert.equal(route(), "overview");
      assert.equal(window.location.hash, "");

      if (mode === "open") {
        await open("review/app-1");
      } else {
        await follow("#review/app-1");
      }
      assert.equal(route(), "review/app-1");
      assert.equal(window.location.hash, "#review/app-1");

      view.rerender({ dirty: true });
      await view.flush();

      await back();
      assert.equal(dialogs().length, 1);
      assert.equal(route(), "review/app-1");
      assert.equal(window.location.hash, "#review/app-1");

      await press("Ở lại tiếp tục chấm");
      assert.equal(dialogs().length, 0);
      assert.equal(route(), "review/app-1");
      assert.equal(window.location.hash, "#review/app-1");
    } finally {
      view.unmount();
    }
  }

  // (b) Non-adjacent jump between two entries sharing "#review/app-1".
  {
    const { view, route, dialogs, press, open, back, go } = mountGuardedShell();
    try {
      await open("review/app-1");
      await open("candidates");
      await open("review/app-1");
      assert.equal(route(), "review/app-1");
      assert.equal(window.location.hash, "#review/app-1");

      await go(-2);
      assert.equal(route(), "review/app-1");
      assert.equal(window.location.hash, "#review/app-1");

      await open("review/app-2");
      assert.equal(route(), "review/app-2");
      assert.equal(window.location.hash, "#review/app-2");

      view.rerender({ dirty: true });
      await view.flush();

      await back();
      assert.equal(dialogs().length, 1);
      assert.equal(route(), "review/app-2");
      assert.equal(window.location.hash, "#review/app-2");

      await press("Ở lại tiếp tục chấm");
      assert.equal(dialogs().length, 0);
      assert.equal(route(), "review/app-2");
      assert.equal(window.location.hash, "#review/app-2");
    } finally {
      view.unmount();
    }
  }
});

test("khung-4: refusing sidebar navigation with an unsaved draft keeps sidebar-active-indicator on the active route", async () => {
  const { view, route, dialogs, press, follow } = mountGuardedShell();
  try {
    await follow("#review/app-1");
    assert.equal(route(), "review/app-1");

    const aside = view.find((n) => n.type === "aside");
    assert.ok(aside, "desktop sidebar must be mounted");
    const findInAside = (pred) => {
      const hit = [];
      const walk = (nodes) => {
        for (const n of nodes) {
          if (!n || typeof n !== "object" || !("type" in n)) continue;
          if (pred(n)) hit.push(n);
          if (Array.isArray(n.children)) walk(n.children);
        }
      };
      walk(aside.children);
      return hit;
    };

    const indicator = findInAside(
      (n) => n.props["data-slot"] === "sidebar-active-indicator",
    )[0];
    assert.ok(indicator, "sidebar-active-indicator must exist");
    const navContainer = indicator.parent;
    assert.ok(navContainer, "indicator must sit inside navContainer");
    navContainer.offsetHeight = 500;

    const navButtons = findInAside(
      (n) => n.type === "button" && n.parent?.type === "li",
    );
    assert.ok(navButtons.length >= 6);
    navButtons.forEach((btn, index) => {
      btn.offsetParent = navContainer;
      btn.offsetHeight = 44;
      btn.offsetTop = index * 48;
    });

    const reviewBtn = navButtons.find((n) => n.text().includes("Chấm điểm"));
    const candidatesBtn = navButtons.find((n) => n.text().includes("Ứng viên"));
    assert.ok(reviewBtn && candidatesBtn);
    const transformAt = (top) => `translate3d(0, ${String(top)}px, 0)`;
    const reviewTransform = transformAt(reviewBtn.offsetTop);
    const candidatesTransform = transformAt(candidatesBtn.offsetTop);

    window.dispatchEvent({ type: "resize" });
    await view.flush();
    assert.equal(indicator.props.style.opacity, 1);
    assert.equal(indicator.props.style.transform, reviewTransform);

    view.rerender({ dirty: true });
    await view.flush();

    const logoBtn = findInAside(
      (n) => n.type === "button" && n.text().includes("CV Manager"),
    )[0];
    const settingsBtn = findInAside(
      (n) => n.type === "button" && n.text().trim() === "Cài đặt",
    )[0];
    const accountBtn = findInAside(
      (n) => n.props["data-slot"] === "sidebar-account-button",
    )[0];
    assert.ok(logoBtn && settingsBtn && accountBtn);

    // Clicking each desktop sidebar navigation control and choosing Stay keeps the indicator pinned on Chấm điểm.
    for (const [label, control] of [
      ["candidates", candidatesBtn],
      ["logo", logoBtn],
      ["settings", settingsBtn],
      ["account", accountBtn],
    ]) {
      control.props.onClick();
      await view.flush();
      assert.equal(dialogs().length, 1, `${label} must open guard dialog`);
      await press("Ở lại tiếp tục chấm");
      assert.equal(dialogs().length, 0);
      assert.equal(route(), "review/app-1");
      assert.equal(
        indicator.props.style.opacity,
        1,
        `${label} refused: indicator opacity must remain 1`,
      );
      assert.equal(
        indicator.props.style.transform,
        reviewTransform,
        `${label} refused: indicator must stay on Chấm điểm`,
      );
      assert.equal(
        indicator.style.opacity,
        "1",
        `${label} refused: imperative indicator opacity must remain 1`,
      );
      assert.equal(
        indicator.style.transform,
        reviewTransform,
        `${label} refused: imperative indicator transform must stay on Chấm điểm`,
      );
    }

    // Leaving to candidates moves the indicator to candidates; leaving to settings hides it.
    candidatesBtn.props.onClick();
    await view.flush();
    await press("Rời màn hình");
    await view.flush();
    assert.equal(route(), "candidates");
    assert.equal(indicator.props.style.opacity, 1);
    assert.equal(indicator.props.style.transform, candidatesTransform);

    settingsBtn.props.onClick();
    await view.flush();
    assert.equal(route(), "settings");
    assert.equal(indicator.props.style.opacity, 0);
  } finally {
    view.unmount();
  }
});

test("khung-8: signed-in AppShell header wraps left, right, and breadcrumb without lg:shrink-0 while preserving both notice halves", () => {
  const view = mount(
    AppShell,
    defaultShellProps({
      route: "positions",
      connectionLost: true,
      connection: "Mất kết nối tạm thời, đang thử lại",
      notice: "Bản thử: chỉ nhập dữ liệu giả",
      children: HarnessReact.createElement("div", null, "positions"),
    }),
  );
  try {
    const header = view.find((n) => n.type === "header");
    assert.ok(header);
    const headerClass = String(header.props.className ?? "");
    assert.ok(headerClass.includes("flex-wrap"), "header must have flex-wrap");

    const leftBlock = header.children[0];
    const rightBlock = header.children[1];
    assert.ok(leftBlock && rightBlock);
    const leftClass = String(leftBlock.props.className ?? "");
    const rightClass = String(rightBlock.props.className ?? "");
    assert.ok(leftClass.includes("flex-wrap"), "left block must wrap");
    assert.equal(
      leftClass.includes("lg:shrink-0"),
      false,
      "left block must not lock lg:shrink-0",
    );
    assert.ok(rightClass.includes("flex-wrap"), "right block must wrap");

    const breadcrumbList = view.find(
      (n) => n.props["data-slot"] === "cv-breadcrumb-list",
    );
    assert.ok(breadcrumbList);
    const breadcrumbClass = String(breadcrumbList.props.className ?? "");
    assert.ok(breadcrumbClass.includes("flex-wrap"));
    assert.equal(breadcrumbClass.includes("flex-nowrap"), false);
    assert.equal(breadcrumbClass.includes("whitespace-nowrap"), false);

    assert.ok(header.text().includes("Bản thử: chỉ nhập dữ liệu giả"));
    assert.ok(header.text().includes("AI chưa kiểm định độc lập"));
    const hiddenHalf = view.find(
      (n) =>
        typeof n.props?.className === "string" &&
        n.props.className.includes("hidden") &&
        n.text().includes("Bản thử: chỉ nhập dữ liệu giả"),
    );
    assert.equal(hiddenHalf, null);
  } finally {
    view.unmount();
  }
});

test("khung-10: opening Review from Overview PendingQueueCard focuses main h1 instead of falling to document.body", async () => {
  const mainSource = readFileSync(
    path.resolve(import.meta.dirname, "../apps/desktop/src/main.tsx"),
    "utf8",
  );
  assert.match(
    mainSource,
    /function openReview\(\s*applicationId: string,\s*runId: string \| null = null,?\s*\)\s*\{\s*go\(reviewHash\(applicationId,\s*runId\),\s*focusHeading\);/u,
    "main.tsx openReview must call go(reviewHash(...), focusHeading)",
  );
  const overviewMatch = /<OverviewDesk\b([\s\S]*?)\/>/u.exec(mainSource);
  assert.ok(overviewMatch, "<OverviewDesk /> must exist in main.tsx");
  assert.match(
    overviewMatch[1],
    /\bopenReview=\{openReview\}/u,
    "<OverviewDesk /> must pass openReview={openReview} so opening Review focuses the heading",
  );

  const pendingRow = {
    application_id: "app-pending-1",
    candidate_id: "cand-1",
    candidate_name: "Nguyễn Văn A",
    company_id: "comp-1",
    company_name: "Công ty Alpha",
    position_id: "pos-1",
    position_title: "Kỹ sư kiểm thử",
    stage: "evaluating",
    stage_label: "Đang đánh giá",
    score_group: "insufficient",
    assessment: null,
    ai_job_state: null,
    rubric_version: 1,
    application_revision: 1,
  };
  const session = fakeSession(async () => ({
    response: { ok: true, status: 200 },
    data: {},
  }));
  const routeOf = (hash) => hash.replace(/^#/u, "") || "overview";

  function OverviewToReviewShell() {
    const { route, open } = useGuardedRoute(routeOf);
    const openReview = (applicationId) => {
      open(reviewHash(applicationId), () => {
        requestAnimationFrame(focusScreenHeading);
      });
    };
    return HarnessReact.createElement(
      AppShell,
      defaultShellProps({
        route: route.split("/")[0],
        sidebarPinned: true,
        onNavigate: (next) => {
          open(next);
        },
      }),
      route === "overview"
        ? HarnessReact.createElement(PendingQueueCard, {
            rowsState: { kind: "ready", rows: [pendingRow] },
            rows: [pendingRow],
            pendingRows: [pendingRow],
            summaryState: { kind: "loading" },
            navigate: () => {},
            openReview,
            onOpenCandidates: () => {},
            onRetry: () => {},
          })
        : HarnessReact.createElement(ReviewHeader, {
            session,
            loaded: null,
            runId: null,
            blocked: false,
            blindOn: false,
            timelineReport: null,
            integrityReport: null,
            reportsLoading: false,
            onOpenIntegrity: () => {},
            onMoved: () => {},
            onAccessLost: () => {},
          }),
    );
  }

  const frames = [];
  const prevRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => {
    frames.push(cb);
    return frames.length;
  };
  const view = mount(
    () =>
      HarnessReact.createElement(
        UnsavedDraftProvider,
        null,
        HarnessReact.createElement(OverviewToReviewShell, null),
      ),
    {},
  );
  const prevQuery = document.querySelector;
  document.querySelector = (selector) => queryShellTree(view, selector);
  try {
    const reviewLink = view.find(
      (n) => n.type === "a" && n.props.href === "#review/app-pending-1",
    );
    assert.ok(reviewLink, "PendingQueueCard must render review link");
    reviewLink.focus();
    assert.equal(document.activeElement, reviewLink);

    let prevented = false;
    reviewLink.props.onClick({
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault() {
        prevented = true;
      },
    });
    assert.equal(prevented, true);
    await view.flush();
    assert.equal(reviewLink.isConnected, false);

    while (frames.length > 0) frames.shift()();
    assert.ok(document.activeElement);
    assert.equal(document.activeElement.type, "h1");
    assert.equal(document.activeElement.text(), "Chấm điểm");
    assert.equal(document.activeElement.isConnected, true);
  } finally {
    document.querySelector = prevQuery;
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
    view.unmount();
  }
});

test("2/khung-3: hash links and Back/Forward restore keyboard focus to main h1 without stealing self-focused targets", async () => {
  const reportRow = {
    application_id: "app-1",
    candidate_id: "cand-1",
    candidate_name: "Nguyễn Văn A",
    company_id: "comp-1",
    company_name: "Công ty Alpha",
    position_id: "pos-1",
    position_title: "Kỹ sư kiểm thử",
    stage: "evaluating",
    stage_label: "Đang đánh giá",
    score_group: "unassessed",
    assessment: null,
    ai_job_state: null,
    rubric_version: 1,
    application_revision: 1,
  };
  const session = fakeSession(async () => ({
    response: { ok: true, status: 200 },
    data: {},
  }));
  const routeOf = (hash) => hash.replace(/^#/u, "") || "review";

  function CandidateAutoFocus() {
    const nameRef = HarnessReact.useRef(null);
    HarnessReact.useEffect(() => {
      nameRef.current?.focus();
    }, []);
    return HarnessReact.createElement(
      "section",
      null,
      HarnessReact.createElement("h1", { tabIndex: -1 }, "Ứng viên"),
      HarnessReact.createElement(
        "h2",
        { ref: nameRef, tabIndex: -1 },
        "Nguyễn Văn A",
      ),
    );
  }

  function HashFocusShell() {
    const { route, open } = useGuardedRoute(routeOf);
    return HarnessReact.createElement(
      AppShell,
      defaultShellProps({
        route: route.split("/")[0],
        sidebarPinned: true,
        onNavigate: (next) => {
          open(next);
        },
      }),
      route === "review"
        ? HarnessReact.createElement(
            "div",
            { key: "review-list" },
            HarnessReact.createElement(
              "h1",
              { tabIndex: -1 },
              "Danh sách chấm điểm",
            ),
            HarnessReact.createElement(ReportTable, {
              rows: [reportRow],
              showPosition: true,
              label: "Hồ sơ chờ chấm",
            }),
          )
        : route === "review/app-1"
          ? HarnessReact.createElement(ReviewHeader, {
              key: "review-detail",
              session,
              loaded: null,
              runId: null,
              blocked: false,
              blindOn: false,
              timelineReport: null,
              integrityReport: null,
              reportsLoading: false,
              onOpenIntegrity: () => {},
              onMoved: () => {},
              onAccessLost: () => {},
            })
          : HarnessReact.createElement(CandidateAutoFocus, {
              key: "candidate-detail",
            }),
    );
  }

  const frames = new Map();
  let nextFrame = 0;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (cb) => {
    const id = ++nextFrame;
    frames.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
  const drainFrames = () => {
    while (frames.size > 0) {
      const [id, cb] = frames.entries().next().value;
      frames.delete(id);
      cb(0);
    }
  };

  const view = mount(
    () =>
      HarnessReact.createElement(
        UnsavedDraftProvider,
        null,
        HarnessReact.createElement(HashFocusShell, null),
      ),
    {},
  );
  const prevQuery = document.querySelector;
  document.querySelector = (selector) => queryShellTree(view, selector);
  try {
    // 1. From clean #review, following ReportTable's <a href="#review/app-1"> focuses new main h1.
    const reportLink = view.find(
      (n) => n.type === "a" && n.props.href === "#review/app-1",
    );
    assert.ok(reportLink, "ReportTable must render review link");
    reportLink.focus();
    assert.equal(document.activeElement, reportLink);

    window.location.hash = reportLink.props.href;
    await view.flush();
    assert.equal(reportLink.isConnected, false);
    drainFrames();
    assert.equal(document.activeElement?.type, "h1");
    assert.equal(document.activeElement?.text(), "Chấm điểm");
    assert.equal(document.activeElement?.isConnected, true);

    // 2. From clean #review/app-1, following ReviewHeader's <a href="#review"> focuses list main h1.
    const backLink = view.find(
      (n) => n.type === "a" && n.props.href === "#review",
    );
    assert.ok(backLink, "ReviewHeader must render back link");
    backLink.focus();
    assert.equal(document.activeElement, backLink);

    window.location.hash = backLink.props.href;
    await view.flush();
    assert.equal(backLink.isConnected, false);
    drainFrames();
    assert.equal(document.activeElement?.type, "h1");
    assert.equal(document.activeElement?.text(), "Danh sách chấm điểm");
    assert.equal(document.activeElement?.isConnected, true);

    // 3. Browser Back while focus is inside the outgoing view restores focus to the restored screen's main h1.
    const listLinkAgain = view.find(
      (n) => n.type === "a" && n.props.href === "#review/app-1",
    );
    assert.ok(listLinkAgain);
    listLinkAgain.focus();
    assert.equal(document.activeElement, listLinkAgain);

    window.history.back();
    await view.flush();
    assert.equal(listLinkAgain.isConnected, false);
    drainFrames();
    assert.equal(document.activeElement?.type, "h1");
    assert.equal(document.activeElement?.text(), "Chấm điểm");
    assert.equal(document.activeElement?.isConnected, true);

    // 4. Does not steal focus when the destination screen already focused a connected element before rAF runs.
    const headerLink = view.find(
      (n) => n.type === "a" && n.props.href === "#review",
    );
    assert.ok(headerLink);
    headerLink.focus();
    window.location.hash = "#candidates/cand-1";
    await view.flush();
    drainFrames();
    assert.equal(document.activeElement?.type, "h2");
    assert.equal(document.activeElement?.text(), "Nguyễn Văn A");
    assert.equal(document.activeElement?.isConnected, true);
  } finally {
    document.querySelector = prevQuery;
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
    if (prevCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = prevCancelRaf;
    view.unmount();
  }
});

test("N2: AppShell header always shows both notice halves wrapped and renders Thiết lập lần đầu statusLabel", () => {
  const view = mount(
    AppShell,
    defaultShellProps({
      route: "login",
      account: null,
      statusLabel: "Thiết lập lần đầu",
      notice: "Bản thử: chỉ nhập dữ liệu giả",
      children: HarnessReact.createElement("div", null, "setup"),
    }),
  );
  try {
    const header = view.find((n) => n.type === "header");
    assert.ok(header);
    assert.ok(header.text().includes("Bản thử: chỉ nhập dữ liệu giả"));
    assert.ok(header.text().includes("AI chưa kiểm định độc lập"));
    assert.equal(
      header.text().includes("AI chưa qua kiểm định độc lập"),
      false,
    );
    const noticeBadge = view.find(
      (n) =>
        typeof n.props?.className === "string" &&
        n.props.className.includes("flex-wrap") &&
        n.text().includes("Bản thử: chỉ nhập dữ liệu giả") &&
        n.text().includes("AI chưa kiểm định độc lập"),
    );
    assert.ok(noticeBadge, "header notice must wrap both halves cleanly");
    const hiddenHalf = view.find(
      (n) =>
        typeof n.props?.className === "string" &&
        n.props.className.includes("hidden") &&
        n.text().includes("Bản thử: chỉ nhập dữ liệu giả"),
    );
    assert.equal(
      hiddenHalf,
      null,
      "notice half must never hide on narrow viewports",
    );
    const status = view.find(
      (n) => n.props["data-slot"] === "cv-shell-status-label",
    );
    assert.equal(status?.text(), "Thiết lập lần đầu");
  } finally {
    view.unmount();
  }
});

test("one name per task", () => {
  assert.equal(staffLabels.review, "Chấm điểm");
  assert.equal(staffLabels.compare, "So sánh");
  assert.equal(staffLabels.screening, "Lượt sàng lọc");

  const FORBIDDEN_PHRASES = [
    "Đối chiếu",
    "Sàng lọc lô",
    "Mở đánh giá",
    "Mở chấm điểm",
    "Chấm hồ sơ",
    "màn hình đánh giá",
    "Đánh giá hồ sơ",
    "danh sách đánh giá",
  ];

  const desktopSrc = path.resolve(import.meta.dirname, "../apps/desktop/src");
  const hits = [];

  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name));
        continue;
      }
      if (!entry.isFile() || !/\.tsx?$/u.test(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      const raw = readFileSync(fullPath, "utf8");
      const stripped = raw
        .replace(/\/\*[\s\S]*?\*\//gu, "")
        .replace(/(^|\s)\/\/.*$/gmu, "$1");
      for (const phrase of FORBIDDEN_PHRASES) {
        if (stripped.includes(phrase)) {
          const rel = path.relative(desktopSrc, fullPath).replaceAll("\\", "/");
          hits.push(`${rel}: ${phrase}`);
        }
      }
    }
  }

  walk(desktopSrc);
  assert.deepEqual(hits, []);
});

test("Y1-1: mobile drawer close button stacks above sidebar header and logo leaves room for it", async () => {
  const navigated = [];
  const view = mount(
    AppShell,
    defaultShellProps({
      route: "reports",
      sidebarPinned: true,
      onNavigate: (next) => {
        navigated.push(next);
      },
    }),
  );
  try {
    const menuBtn = view.find(
      (n) =>
        n.type === "button" && n.props["aria-label"] === "Mở thanh điều hướng",
    );
    assert.ok(menuBtn);
    menuBtn.props.onClick();
    await view.flush();

    const sheet = view.find((n) => n.props["data-slot"] === "cv-sheet-content");
    assert.ok(sheet);
    const closeBtn = sheet.find(
      (n) => n.type === "button" && n.props["aria-label"] === "Đóng bảng phụ",
    );
    assert.ok(closeBtn);
    assert.ok(String(closeBtn.props.className).split(/\s+/u).includes("z-20"));

    const logoBtn = sheet.find(
      (n) => n.type === "button" && n.text().includes("CV Manager"),
    );
    assert.ok(logoBtn);
    assert.equal(
      String(logoBtn.props.className).split(/\s+/u).includes("z-10"),
      false,
    );
    const headerTokens = String(logoBtn.parent?.props.className).split(/\s+/u);
    assert.ok(headerTokens.includes("pr-16"));

    // Expanded desktop sidebar keeps px-3 beside the pin button, never pr-16.
    const desktopLogo = view
      .find((n) => n.props["data-slot"] === "desktop-sidebar")
      .find((n) => n.type === "button" && n.text().includes("CV Manager"));
    assert.ok(desktopLogo);
    const desktopHeader = String(desktopLogo.parent?.props.className);
    const desktopTokens = desktopHeader.split(/\s+/u);
    assert.ok(desktopTokens.includes("px-3"));
    assert.equal(desktopTokens.includes("pr-16"), false);

    // Closing dismisses without navigating and restores focus to menuBtn.
    closeBtn.props.onClick();
    await view.flush();
    assert.equal(
      view.find((n) => n.props["data-slot"] === "cv-sheet-content"),
      null,
    );
    assert.deepEqual(navigated, []);
    assert.equal(document.activeElement, menuBtn);
  } finally {
    view.unmount();
  }
});

test("Y1-2: Escape cancels a pending hover-open timer on DesktopSidebar", async () => {
  const { aside, item, at, tabTo, view } = mountSidebar();
  try {
    // Branch A: keyboard-opened overlay, then pointer enters and Escape closes.
    await tabTo(item("Ứng viên"));
    assert.equal(at(), "overlay");
    aside().props.onPointerEnter({ pointerType: "mouse" });
    window.dispatchEvent({ type: "keydown", key: "Escape" });
    await view.flush();
    assert.equal(at(), "compact");

    // Past OPEN_DELAY_MS (150ms): the cancelled timer must not reopen it.
    await wait(220);
    await view.flush();
    assert.equal(at(), "compact");

    // Branch B: hover-opened with focus outside, quick re-enter, then Escape.
    aside().props.onPointerEnter({ pointerType: "mouse" });
    await view.waitFor(() => at() === "overlay");
    aside().props.onPointerLeave({ currentTarget: aside() });
    await wait(40);
    aside().props.onPointerEnter({ pointerType: "mouse" });
    window.dispatchEvent({ type: "keydown", key: "Escape" });
    await view.flush();
    assert.equal(at(), "compact");

    await wait(220);
    await view.flush();
    assert.equal(at(), "compact");
  } finally {
    view.unmount();
  }
});

test("Y1-3: widening past 64rem closes the mobile drawer and focuses main", async () => {
  let view;
  const listeners = new Set();
  const queried = [];
  const mql = {
    matches: false,
    addEventListener(type, fn) {
      if (type === "change") listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "change") listeners.delete(fn);
    },
  };
  const fireWidth = (matches) => {
    mql.matches = matches;
    for (const fn of [...listeners]) fn({ matches });
  };
  let hadMatchMedia = false;
  let prevMatchMedia;
  let prevQuery;
  try {
    view = mount(AppShell, defaultShellProps());
    hadMatchMedia = Object.hasOwn(window, "matchMedia");
    prevMatchMedia = window.matchMedia;
    prevQuery = document.querySelector;
    window.matchMedia = (query) => {
      queried.push(query);
      return mql;
    };
    document.querySelector = (selector) => queryShellTree(view, selector);

    const drawer = () =>
      view.find((n) => n.props["data-slot"] === "cv-sheet-content");
    const menuBtn = () =>
      view.find(
        (n) =>
          n.type === "button" &&
          n.props["aria-label"] === "Mở thanh điều hướng",
      );
    const main = () => view.find((n) => n.type === "main");

    menuBtn().props.onClick();
    await view.flush();
    assert.ok(drawer());
    assert.ok(queried.includes("(min-width: 64rem)"));

    fireWidth(true);
    await view.flush();
    assert.equal(drawer(), null);
    assert.equal(document.activeElement, main());

    // Narrowing keeps drawer closed; narrow Escape returns focus to menuBtn.
    fireWidth(false);
    await view.flush();
    assert.equal(drawer(), null);

    menuBtn().props.onClick();
    await view.flush();
    assert.ok(drawer());
    window.dispatchEvent({ type: "keydown", key: "Escape" });
    await view.flush();
    assert.equal(drawer(), null);
    assert.equal(document.activeElement, menuBtn());

    // Open AlertDialog keeps focus when widening closes the drawer.
    menuBtn().props.onClick();
    await view.flush();
    const logoutBtn = drawer().find(
      (n) => n.type === "button" && n.props["aria-label"] === "Đăng xuất",
    );
    assert.ok(logoutBtn);
    logoutBtn.props.onClick();
    await view.flush();
    const alertDialog = view.find((n) => n.props.role === "alertdialog");
    assert.ok(alertDialog);
    const stayBtn = alertDialog.find(
      (n) => n.type === "button" && n.text().trim() === "Ở lại",
    );
    assert.ok(stayBtn);
    stayBtn.focus();

    fireWidth(true);
    await view.flush();
    assert.equal(drawer(), null);
    assert.ok(view.find((n) => n.props.role === "alertdialog"));
    assert.equal(document.activeElement, stayBtn);
  } finally {
    if (view) {
      if (prevQuery !== undefined) document.querySelector = prevQuery;
      if (hadMatchMedia) window.matchMedia = prevMatchMedia;
      else delete window.matchMedia;
      view.unmount();
    }
  }
});

test("Y1-4: SidebarNavContent scrolls as a column and keeps a min-height on nav", () => {
  const view = mount(AppShell, defaultShellProps({ sidebarPinned: true }));
  try {
    const nav = view.find(
      (n) => n.type === "nav" && n.props["aria-label"] === "Điều hướng chính",
    );
    assert.ok(nav);
    const navTokens = String(nav.props.className).split(/\s+/u);
    assert.ok(navTokens.includes("min-h-28"));
    assert.equal(navTokens.includes("min-h-0"), false);
    assert.ok(navTokens.includes("[@media(max-height:23rem)]:overscroll-auto"));

    const columnTokens = String(nav.parent?.props.className).split(/\s+/u);
    assert.ok(columnTokens.includes("overflow-y-auto"));
    assert.ok(columnTokens.includes("overscroll-contain"));
  } finally {
    view.unmount();
  }
});

test("Y1-5: F11 fullscreen hint sets aria-live polite so hideOthers keeps it exposed", () => {
  const view = mount(FullscreenShortcut, {});
  try {
    const hint = view.find((n) => n.props["data-slot"] === "fullscreen-hint");
    assert.ok(hint);
    assert.equal(hint.props.role, "status");
    assert.equal(hint.props["aria-live"], "polite");
    assert.equal(hint.props["aria-atomic"], "true");
  } finally {
    view.unmount();
  }
});
