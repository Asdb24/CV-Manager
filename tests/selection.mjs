import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const h = HarnessReact.createElement;

const { pageState, readAll, withItems } = loadTsxModule(
  "apps/desktop/src/selection/selection.ts",
);
const { useSelection } = loadTsxModule(
  "apps/desktop/src/selection/use-selection.ts",
);
const { SelectPageCheckbox, SelectionBar } = loadTsxModule(
  "apps/desktop/src/selection/selection-bar.tsx",
);
const { CompanyRepository } = loadTsxModule(
  "packages/api-client/src/company.ts",
);
const { MemorySessionState } = loadTsxModule(
  "packages/api-client/src/session.ts",
);
const { candidateAdapter } = loadTsxModule(
  "apps/desktop/src/candidate-adapter.ts",
);

test("withItems updates immutably and pageState distinguishes empty, none, partial and all", () => {
  const a = { id: "a", label: "A", revision: 1 };
  const b = { id: "b", label: "B", revision: 2 };
  const original = new Map();
  const two = withItems(original, [a, b], true);
  assert.equal(original.size, 0);
  assert.equal(two.size, 2);
  assert.equal(two.get("a")?.revision, 1);

  const one = withItems(two, [b], false);
  assert.equal(two.size, 2);
  assert.equal(one.size, 1);
  assert.equal(one.has("a"), true);

  assert.equal(pageState(original, []), false);
  assert.equal(pageState(original, [a, b]), false);
  assert.equal(pageState(one, [a, b]), "indeterminate");
  assert.equal(pageState(two, [a, b]), true);
});

test("readAll follows next_after cursors, deduplicates ids, and stops on abort", async () => {
  const pages = {
    null: {
      items: [
        { id: "a", label: "A", revision: 1 },
        { id: "b", label: "B", revision: 2 },
      ],
      next_after: "x",
    },
    x: {
      items: [
        { id: "b", label: "B", revision: 2 },
        { id: "c", label: "C", revision: 3 },
      ],
      next_after: "y",
    },
    y: {
      items: [{ id: "d", label: "D", revision: 4 }],
      next_after: null,
    },
  };
  const cursors = [];
  const all = await readAll(async (after) => {
    cursors.push(after);
    return pages[String(after)];
  }, new AbortController().signal);
  assert.deepEqual(cursors, [null, "x", "y"]);
  assert.deepEqual(
    all.map((item) => item.id),
    ["a", "b", "c", "d"],
  );
  assert.deepEqual(
    all.map((item) => item.revision),
    [1, 2, 3, 4],
  );

  const controller = new AbortController();
  const abortedCursors = [];
  await assert.rejects(
    readAll(async (after) => {
      abortedCursors.push(after);
      if (after === "x") controller.abort();
      return pages[String(after)];
    }, controller.signal),
    (error) => error?.name === "AbortError",
  );
  assert.deepEqual(abortedCursors, [null, "x"]);
});

test("useSelection keeps selection across pages, clears immediately on scopeKey change and never revives old scope", async () => {
  const sizesOnRender = [];
  let current = null;
  function Probe({ scopeKey, page }) {
    const list = useSelection(
      scopeKey,
      async () => ({
        items: [],
        next_after: null,
      }),
      [],
    );
    current = list;
    sizesOnRender.push({ scopeKey, page, size: list.selection.size });
    return h("div", null, String(list.selection.size));
  }

  const view = mount(Probe, { scopeKey: "scope-A", page: 1 });
  try {
    current.toggle(
      [
        { id: "1", label: "Một" },
        { id: "2", label: "Hai" },
      ],
      true,
    );
    await view.flush();
    assert.equal(current.selection.size, 2);

    // Changing page with the same scopeKey preserves selection.
    view.rerender({ scopeKey: "scope-A", page: 2 });
    await view.flush();
    assert.equal(current.selection.size, 2);

    // Changing scopeKey clears immediately on the very first render.
    const countBeforeSwitch = sizesOnRender.length;
    view.rerender({ scopeKey: "scope-B", page: 1 });
    assert.equal(sizesOnRender[countBeforeSwitch].scopeKey, "scope-B");
    assert.equal(sizesOnRender[countBeforeSwitch].size, 0);
    await view.flush();
    assert.equal(current.selection.size, 0);

    // Switching back to the old scopeKey must stay at 0 (never revive old selection).
    view.rerender({ scopeKey: "scope-A", page: 1 });
    await view.flush();
    assert.equal(current.selection.size, 0);
  } finally {
    view.unmount();
  }
});

test("SelectionBar counts all across pages, selects all, skips counting on single page, and retains kept items", async () => {
  const page1 = [
    { id: "c1", label: "Công ty 1" },
    { id: "c2", label: "Công ty 2" },
  ];
  const allItems = [
    ...page1,
    { id: "c3", label: "Công ty 3" },
    { id: "c4", label: "Công ty 4" },
    { id: "c5", label: "Công ty 5" },
  ];
  let readCalls = 0;
  let resolveRead;
  let listApi = null;

  function Probe({ hasMorePages }) {
    const list = useSelection(
      "scope-1",
      async () => {
        readCalls += 1;
        await new Promise((resolve) => {
          resolveRead = resolve;
        });
        return { items: allItems, next_after: null };
      },
      page1,
    );
    listApi = list;
    const pageSelected = pageState(list.selection, page1) === true;
    return h(SelectionBar, {
      list,
      noun: "công ty",
      pageSelected,
      hasMorePages,
      disabled: false,
      onDelete: () => {},
    });
  }

  // Single page: selecting the full page must NOT trigger countAll.
  const singleView = mount(Probe, { hasMorePages: false });
  try {
    listApi.toggle(page1, true);
    await singleView.flush();
    assert.equal(readCalls, 0);
    assert.ok(singleView.text().includes("Đã chọn 2"));
    assert.ok(singleView.text().includes("Xóa 2 công ty"));
  } finally {
    singleView.unmount();
  }

  // Multi-page: selecting the full page counts all, offers Select All, and keeps unremoved items.
  const multiView = mount(Probe, { hasMorePages: true });
  try {
    listApi.toggle(page1, true);
    await multiView.flush();
    assert.equal(readCalls, 1);
    assert.ok(multiView.text().includes("Đang đếm toàn bộ kết quả…"));

    resolveRead();
    await multiView.waitFor(() =>
      multiView.text().includes("Chọn tất cả 5 kết quả"),
    );

    const selectAllBtn = multiView.find(
      (n) => n.type === "button" && n.text().trim() === "Chọn tất cả 5 kết quả",
    );
    assert.ok(selectAllBtn);
    selectAllBtn.props.onClick();
    await multiView.flush();

    assert.ok(multiView.text().includes("Đã chọn 5"));
    assert.ok(multiView.text().includes("Xóa 5 công ty"));
    assert.equal(multiView.text().includes("Chọn tất cả 5 kết quả"), false);

    // 4 deleted, 1 kept -> 1 remains selected.
    listApi.remove(["c1", "c2", "c3", "c4"]);
    await multiView.flush();
    assert.ok(multiView.text().includes("Đã chọn 1"));
    assert.deepEqual(
      listApi.targets().map((item) => item.id),
      ["c5"],
    );
  } finally {
    multiView.unmount();
  }
});

test("CompanyRepository.list and CandidateClient.list only send limit when provided", async () => {
  const urls = [];
  const server = createServer((request, response) => {
    urls.push(request.url);
    response.setHeader("Content-Type", "application/json");
    if (request.url.startsWith("/staff/v1/companies")) {
      response.end(
        JSON.stringify({
          items: [],
          next_after: null,
          limit: 50,
          constraints: {
            version: "v1",
            name_characters: 200,
            location_characters: 200,
            email_characters: 160,
            phone_characters: 40,
            page_size: 20,
            max_page_size: 200,
            search_characters: 120,
            duplicate_limit: 10,
          },
        }),
      );
      return;
    }
    if (request.url.startsWith("/staff/v1/candidates")) {
      response.end(
        JSON.stringify({
          items: [],
          next_after: null,
          limit: 50,
          constraints: {
            version: "v1",
            name_characters: 200,
            email_characters: 160,
            phone_characters: 40,
            source_characters: 500,
            reason_characters: 500,
            page_size: 20,
            max_page_size: 200,
            search_characters: 120,
            duplicate_limit: 10,
          },
        }),
      );
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");

  const session = new MemorySessionState({
    instanceId: "inst-1",
    realmKey: "realm-1",
    mode: "standalone",
    origin: `http://127.0.0.1:${String(address.port)}`,
    timeoutMs: 2000,
  });
  session.accept(session.ticket(), {
    token: "synthetic-token",
    identity: {
      instance_id: "inst-1",
      tenant_id: "tenant-1",
      user_id: "user-1",
      session_id: "sess-1",
      login_name: "admin",
      role: "admin",
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    },
  });

  try {
    const repo = new CompanyRepository(session);
    const signal = new AbortController().signal;
    await repo.list("", false, null, signal);
    await repo.list("", false, null, signal, 200);

    const candidates = candidateAdapter(session);
    await candidates.list("", false, null, signal);
    await candidates.list("", false, null, signal, 200);

    const parsed = urls.map((u) => new URL(u, "http://127.0.0.1"));
    assert.equal(parsed[0].searchParams.has("limit"), false);
    assert.equal(parsed[1].searchParams.get("limit"), "200");
    assert.equal(parsed[2].searchParams.has("limit"), false);
    assert.equal(parsed[3].searchParams.get("limit"), "200");
  } finally {
    session.clear();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("useSelection resets countAll when page reloads (null) and aborts in-flight count on remove()", async () => {
  const page1 = [
    { id: "c1", label: "Công ty thử 1" },
    { id: "c2", label: "Công ty thử 2" },
  ];
  let allResults = [
    ...page1,
    { id: "c3", label: "Công ty thử 3" },
    { id: "c4", label: "Công ty thử 4" },
    { id: "c5", label: "Công ty thử 5" },
  ];
  let readCalls = 0;
  let lastSignal = null;
  let pendingResolve = null;
  let deferRead = false;
  let listApi = null;

  function Probe({ page }) {
    const list = useSelection(
      "scope-reload",
      async (_after, signal) => {
        readCalls += 1;
        lastSignal = signal;
        if (deferRead) {
          await new Promise((resolve) => {
            pendingResolve = resolve;
          });
        }
        return { items: allResults, next_after: null };
      },
      page,
    );
    listApi = list;
    const pageSelected =
      page !== null &&
      page.length > 0 &&
      pageState(list.selection, page) === true;
    return h(SelectionBar, {
      list,
      noun: "công ty",
      pageSelected,
      hasMorePages: true,
      disabled: false,
      onDelete: () => {},
    });
  }

  const view = mount(Probe, { page: page1 });
  try {
    // 1. Select full page -> counts 5 matching results.
    listApi.toggle(page1, true);
    await view.waitFor(() => view.text().includes("Chọn tất cả 5 kết quả"));
    assert.equal(readCalls, 1);

    // 2. One matching company is renamed/archived and list reloads (page -> null -> fresh page).
    allResults = allResults.filter((item) => item.id !== "c5");
    view.rerender({ page: null });
    await view.flush();
    assert.equal(listApi.all.kind, "idle");

    view.rerender({ page: [...page1] });
    await view.waitFor(() => view.text().includes("Chọn tất cả 4 kết quả"));
    assert.equal(readCalls, 2);

    const selectAllBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Chọn tất cả 4 kết quả",
    );
    assert.ok(selectAllBtn);
    selectAllBtn.props.onClick();
    await view.flush();
    assert.deepEqual(
      listApi.targets().map((item) => item.id),
      ["c1", "c2", "c3", "c4"],
    );

    // 3. remove() aborts an in-flight countAll so stale results cannot publish afterward.
    listApi.clear();
    await view.flush();
    deferRead = true;
    view.rerender({ page: null });
    await view.flush();
    view.rerender({ page: [...page1] });
    await view.flush();
    listApi.toggle(page1, true);
    await view.flush();
    assert.equal(listApi.all.kind, "counting");
    const abortedSignal = lastSignal;
    assert.equal(abortedSignal?.aborted, false);

    listApi.remove(["c1"]);
    await view.flush();
    assert.equal(abortedSignal?.aborted, true);
    assert.equal(listApi.all.kind, "idle");

    pendingResolve();
    await view.flush();
    assert.equal(listApi.all.kind, "idle");
  } finally {
    pendingResolve?.();
    view.unmount();
  }
});

test("useSelection updates stored target label and revision from reloaded page without churning unchanged state", async () => {
  let listApi = null;
  function Probe({ page }) {
    const list = useSelection(
      "scope-sync",
      async () => ({ items: [], next_after: null }),
      page,
    );
    listApi = list;
    return h(
      "div",
      null,
      list
        .targets()
        .map((t) => `${t.label}@${String(t.revision)}`)
        .join(","),
    );
  }

  const initialPage = [
    { id: "a", label: "Nguyễn Văn A", revision: 1 },
    { id: "b", label: "Trần Thị B", revision: 1 },
  ];
  const view = mount(Probe, { page: initialPage });
  try {
    listApi.toggle(initialPage, true);
    await view.flush();
    assert.deepEqual(listApi.targets(), initialPage);

    // Reload brings a newer name and revision for "a"; selection refreshes in place.
    const updatedPage = [
      { id: "a", label: "Nguyễn Văn A (mới)", revision: 2 },
      { id: "b", label: "Trần Thị B", revision: 1 },
    ];
    view.rerender({ page: updatedPage });
    await view.flush();
    assert.deepEqual(listApi.targets(), updatedPage);

    // Identical target values on a fresh array keep the exact same selection Map reference.
    const stableSelection = listApi.selection;
    view.rerender({
      page: [
        { id: "a", label: "Nguyễn Văn A (mới)", revision: 2 },
        { id: "b", label: "Trần Thị B", revision: 1 },
      ],
    });
    await view.flush();
    assert.equal(listApi.selection, stableSelection);
  } finally {
    view.unmount();
  }
});

test("SelectionBar keeps a permanent sr-only status region, uses --shell-sticky-top, and restores focus on Select All and Clear", async () => {
  const page1 = [
    { id: "c1", label: "Công ty 1" },
    { id: "c2", label: "Công ty 2" },
  ];
  const allItems = [
    ...page1,
    { id: "c3", label: "Công ty 3" },
    { id: "c4", label: "Công ty 4" },
    { id: "c5", label: "Công ty 5" },
  ];
  let failNext = true;
  let resolveRead;
  let listApi = null;

  function Probe() {
    const selectPageRef = HarnessReact.useRef(null);
    const list = useSelection(
      "scope-a11y",
      async () => {
        await new Promise((resolve) => {
          resolveRead = resolve;
        });
        if (failNext) {
          failNext = false;
          throw new Error("COUNT_FAILED");
        }
        return { items: allItems, next_after: null };
      },
      page1,
    );
    listApi = list;
    return h(
      "div",
      null,
      h(SelectPageCheckbox, {
        items: page1,
        list,
        checkboxRef: selectPageRef,
      }),
      h(SelectionBar, {
        list,
        noun: "công ty",
        pageSelected: pageState(list.selection, page1) === true,
        hasMorePages: true,
        disabled: false,
        onDelete: () => {},
        selectPageRef,
      }),
    );
  }

  const view = mount(Probe, {});
  try {
    // Live status region exists even when nothing is selected, and is empty.
    const statusNode = () =>
      view.find(
        (n) =>
          n.type === "p" &&
          n.props.role === "status" &&
          n.props.className?.includes("sr-only"),
      );
    assert.ok(statusNode());
    assert.equal(statusNode().text(), "");
    assert.equal(
      view.find((n) => n.props["aria-label"] === "Các mục đã chọn"),
      null,
    );

    // Selecting full page announces counting, then failure, then ready count.
    listApi.toggle(page1, true);
    await view.flush();
    assert.equal(statusNode().text(), "Đã chọn 2. Đang đếm toàn bộ kết quả…");

    const region = view.find(
      (n) => n.props["aria-label"] === "Các mục đã chọn",
    );
    assert.ok(region);
    assert.ok(region.props.className.includes("top-[var(--shell-sticky-top)]"));
    assert.ok(region.props.className.includes("z-20"));
    assert.equal(region.props.className.includes("top-0"), false);
    assert.equal(
      view.find((n) => n.type === "span" && n.props["aria-live"] !== undefined),
      null,
    );

    resolveRead();
    await view.waitFor(
      () => statusNode().text() === "Đã chọn 2. Chưa đếm được toàn bộ kết quả.",
    );

    const retryBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Thử lại",
    );
    assert.ok(retryBtn);
    retryBtn.props.onClick();
    await view.flush();
    assert.equal(statusNode().text(), "Đã chọn 2. Đang đếm toàn bộ kết quả…");

    resolveRead();
    await view.waitFor(
      () => statusNode().text() === "Đã chọn 2. Có thể chọn tất cả 5 kết quả.",
    );

    // Clicking "Chọn tất cả" moves focus to "Bỏ chọn".
    const selectAllBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Chọn tất cả 5 kết quả",
    );
    assert.ok(selectAllBtn);
    selectAllBtn.props.onClick();
    await view.flush();
    const clearBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Bỏ chọn",
    );
    assert.ok(clearBtn);
    assert.equal(globalThis.document.activeElement, clearBtn);
    assert.equal(statusNode().text(), "Đã chọn 5");

    // Clicking "Bỏ chọn" moves focus back to the "Chọn cả trang" checkbox.
    clearBtn.props.onClick();
    await view.flush();
    const selectPageBox = view.find(
      (n) =>
        n.props.role === "checkbox" &&
        n.props["aria-label"] === "Chọn cả trang",
    );
    assert.ok(selectPageBox);
    assert.equal(globalThis.document.activeElement, selectPageBox);
    assert.equal(statusNode().text(), "");
  } finally {
    resolveRead?.();
    view.unmount();
  }
});

test("useSelection invalidates countAll cache on direct background page refresh without going through null", async () => {
  const initialPage = [
    { id: "cand-a", label: "Nguyễn Văn A", revision: 1 },
    { id: "cand-b", label: "Trần Thị B", revision: 1 },
  ];
  let allResults = [
    ...initialPage,
    { id: "cand-c", label: "Lê Văn C", revision: 1 },
    { id: "cand-d", label: "Phạm Thị D", revision: 1 },
    { id: "cand-e", label: "Hoàng Văn E", revision: 1 },
  ];
  let readCalls = 0;
  let listApi = null;

  function Probe({ page }) {
    const list = useSelection(
      "scope-bg-refresh",
      async () => {
        readCalls += 1;
        return { items: allResults, next_after: null };
      },
      page,
      null,
    );
    listApi = list;
    const pageSelected =
      page !== null &&
      page.length > 0 &&
      pageState(list.selection, page) === true;
    return h(SelectionBar, {
      list,
      noun: "ứng viên",
      pageSelected,
      hasMorePages: true,
      disabled: false,
      onDelete: () => {},
    });
  }

  const view = mount(Probe, { page: initialPage });
  try {
    // 1. Select full page -> countAll caches "Nguyễn Văn A" and 5 results.
    listApi.toggle(initialPage, true);
    await view.flush();
    await view.waitFor(() => view.text().includes("Chọn tất cả 5 kết quả"));
    assert.equal(readCalls, 1);

    // 2. Clear selection; background refresh delivers masked page directly (NO null) and 4 results.
    listApi.clear();
    await view.flush();
    const maskedPage = [
      { id: "cand-a", label: "Hồ sơ #CANDA000", revision: 1 },
      { id: "cand-b", label: "Trần Thị B", revision: 1 },
    ];
    allResults = [
      ...maskedPage,
      { id: "cand-c", label: "Lê Văn C", revision: 1 },
      { id: "cand-d", label: "Phạm Thị D", revision: 1 },
    ];
    view.rerender({ page: maskedPage });
    await view.flush();
    assert.equal(listApi.all.kind, "idle");

    // 3. Re-selecting full page recounts fresh masked labels and new count (4).
    listApi.toggle(maskedPage, true);
    await view.flush();
    await view.waitFor(() => view.text().includes("Chọn tất cả 4 kết quả"));
    assert.equal(readCalls, 2);

    const selectAllBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Chọn tất cả 4 kết quả",
    );
    assert.ok(selectAllBtn);
    selectAllBtn.props.onClick();
    await view.flush();

    const labels = listApi.targets().map((item) => item.label);
    assert.equal(labels.includes("Nguyễn Văn A"), false);
    assert.equal(labels.includes("Hồ sơ #CANDA000"), true);
    assert.equal(listApi.targets().length, 4);
  } finally {
    view.unmount();
  }
});

test("useSelection drops items that leave the current pageKey while preserving selections on other pages", async () => {
  let listApi = null;
  function Probe({ page, pageKey }) {
    const list = useSelection(
      "scope-prune",
      async () => ({ items: [], next_after: null }),
      page,
      pageKey,
    );
    listApi = list;
    return h(
      "div",
      null,
      list
        .targets()
        .map((item) => item.id)
        .join(","),
    );
  }

  const c1 = { id: "c1", label: "Công ty 1" };
  const c2 = { id: "c2", label: "Công ty 2" };
  const c3 = { id: "c3", label: "Công ty 3" };
  const c4 = { id: "c4", label: "Công ty 4" };

  // Single-page reload: items disappearing from [c1, c2] -> [c2] -> [] are pruned to 0.
  const singleView = mount(Probe, { page: [c1, c2], pageKey: null });
  try {
    listApi.toggle([c1, c2], true);
    await singleView.flush();
    assert.deepEqual(
      listApi.targets().map((item) => item.id),
      ["c1", "c2"],
    );

    singleView.rerender({ page: null, pageKey: null });
    await singleView.flush();
    singleView.rerender({ page: [c2], pageKey: null });
    await singleView.flush();
    assert.deepEqual(
      listApi.targets().map((item) => item.id),
      ["c2"],
    );

    singleView.rerender({ page: [], pageKey: null });
    await singleView.flush();
    assert.equal(listApi.selection.size, 0);
  } finally {
    singleView.unmount();
  }

  // Multi-page: refreshing page 1 drops c1 that left page 1, while switching to page 2 keeps c2.
  const multiView = mount(Probe, { page: [c1, c2], pageKey: null });
  try {
    listApi.toggle([c1, c2], true);
    await multiView.flush();

    // Direct refresh on page 1 (same pageKey: null) without going through null.
    multiView.rerender({ page: [c2, c3], pageKey: null });
    await multiView.flush();
    assert.deepEqual(
      listApi.targets().map((item) => item.id),
      ["c2"],
    );

    // Navigating to page 2 (new pageKey) keeps c2 selected from page 1.
    multiView.rerender({ page: [c3, c4], pageKey: "cursor-2" });
    await multiView.flush();
    assert.deepEqual(
      listApi.targets().map((item) => item.id),
      ["c2"],
    );
  } finally {
    multiView.unmount();
  }
});

test("nguoi-1: SelectionBar reconciles off-page selections once on Delete without extra paging/refresh calls, handles failure/retry and joins in-flight countAll", async () => {
  const c1 = { id: "c1", label: "Nguyễn Văn 1", revision: 1 };
  const c2 = { id: "c2", label: "Nguyễn Văn 2", revision: 1 };
  const c3 = { id: "c3", label: "Nguyễn Văn 3", revision: 1 };
  const c4 = { id: "c4", label: "Nguyễn Văn 4", revision: 1 };
  const c5 = { id: "c5", label: "Nguyễn Thị Ẩn", revision: 1 };
  const c6 = { id: "c6", label: "Công ty Mới 6", revision: 1 };

  let allResults = [c1, c2, c3, c4, c5];
  let readCalls = 0;
  let deferRead = false;
  let failNext = false;
  let releaseRead = null;
  let listApi = null;
  const deletedBatches = [];

  function Probe({ page, pageKey, hasMorePages }) {
    const list = useSelection(
      "scope-nguoi-1",
      async () => {
        readCalls += 1;
        if (deferRead) {
          await new Promise((resolve) => {
            releaseRead = resolve;
          });
        }
        if (failNext) {
          failNext = false;
          throw new Error("COUNT_ALL_FAILED");
        }
        return { items: allResults, next_after: null };
      },
      page,
      pageKey,
    );
    listApi = list;
    const pageSelected =
      page !== null &&
      page.length > 0 &&
      pageState(list.selection, page) === true;
    return h(SelectionBar, {
      list,
      noun: "ứng viên",
      pageSelected,
      hasMorePages,
      disabled: false,
      onDelete: (targets) => {
        deletedBatches.push(targets);
      },
    });
  }

  const deleteButton = (view) =>
    view.find(
      (n) =>
        n.type === "button" &&
        (n.text().trim().startsWith("Xóa ") ||
          n.text().trim() === "Đang kiểm tra…"),
    );

  const view = mount(Probe, {
    page: [c1, c2],
    pageKey: null,
    hasMorePages: true,
  });
  try {
    // 1. Partial off-page selection: tick c1 on page 1, move to page 2 and tick c3.
    //    Paging and background refresh make 0 countAll calls; pressing Delete reconciles once.
    listApi.toggle([c1], true);
    await view.flush();
    view.rerender({ page: null, pageKey: "cursor-2", hasMorePages: true });
    await view.flush();
    view.rerender({ page: [c3, c4], pageKey: "cursor-2", hasMorePages: true });
    await view.flush();
    listApi.toggle([c3], true);
    await view.flush();
    assert.equal(readCalls, 0);

    // Background refresh on page 2 while c1's consent expires and becomes masked on the server.
    allResults = [
      { id: "c1", label: "Hồ sơ #C1000000", revision: 1 },
      c2,
      c3,
      c4,
      c5,
    ];
    view.rerender({
      page: [{ ...c3 }, { ...c4 }],
      pageKey: "cursor-2",
      hasMorePages: true,
    });
    await view.flush();
    assert.equal(readCalls, 0);

    deferRead = true;
    deleteButton(view).props.onClick();
    await view.flush();
    assert.equal(readCalls, 1);
    assert.equal(deletedBatches.length, 0);
    assert.equal(deleteButton(view)?.text().trim(), "Đang kiểm tra…");
    assert.equal(deleteButton(view)?.props.disabled, true);

    deferRead = false;
    releaseRead();
    releaseRead = null;
    await view.waitFor(() => deletedBatches.length === 1);
    assert.deepEqual(
      deletedBatches[0].map((item) => item.id),
      ["c1", "c3"],
    );
    assert.equal(
      deletedBatches[0].find((item) => item.id === "c1")?.label,
      "Hồ sơ #C1000000",
    );
    assert.equal(
      listApi.targets().some((item) => item.label === "Nguyễn Văn 1"),
      false,
    );

    // 2. Select all 5, untick one row, background refresh (0 calls), then press Delete -> reconciles once.
    allResults = [c1, c2, c3, c4, c5];
    listApi.clear();
    await view.flush();
    view.rerender({ page: [c1, c2], pageKey: null, hasMorePages: true });
    await view.flush();
    listApi.toggle([c1, c2], true);
    await view.flush();
    await view.waitFor(() => view.text().includes("Chọn tất cả 5 kết quả"));
    assert.equal(readCalls, 2);

    view
      .find(
        (n) =>
          n.type === "button" && n.text().trim() === "Chọn tất cả 5 kết quả",
      )
      .props.onClick();
    await view.flush();
    listApi.toggle([c1], false);
    await view.flush();

    allResults = [
      c1,
      c2,
      c3,
      { id: "c5", label: "Hồ sơ #C5000000", revision: 1 },
    ];
    view.rerender({
      page: [{ ...c1 }, { ...c2 }],
      pageKey: null,
      hasMorePages: true,
    });
    await view.flush();
    assert.equal(readCalls, 2);

    deleteButton(view).props.onClick();
    await view.flush();
    await view.waitFor(() => deletedBatches.length === 2);
    assert.equal(readCalls, 3);
    assert.deepEqual(
      deletedBatches[1].map((item) => item.id),
      ["c2", "c3", "c5"],
    );
    assert.equal(
      deletedBatches[1].find((item) => item.id === "c5")?.label,
      "Hồ sơ #C5000000",
    );

    // 3. List shrinks to a single page while off-page items remain selected -> Delete reconciles once.
    allResults = [c1, c2];
    view.rerender({
      page: [{ ...c1 }, { ...c2 }],
      pageKey: null,
      hasMorePages: false,
    });
    await view.flush();
    assert.equal(readCalls, 3);

    deleteButton(view).props.onClick();
    await view.flush();
    await view.waitFor(() => deletedBatches.length === 3);
    assert.equal(readCalls, 4);
    assert.deepEqual(
      deletedBatches[2].map((item) => item.id),
      ["c2"],
    );

    // 4. Failed reconciliation on Delete reports error with Retry and does not open dialog; Retry opens reconciled dialog.
    view.rerender({ page: [c3, c4], pageKey: "cursor-2", hasMorePages: true });
    await view.flush();
    allResults = [{ id: "c2", label: "Hồ sơ #C2000000", revision: 2 }, c3, c4];
    failNext = true;

    deleteButton(view).props.onClick();
    await view.flush();
    await view.waitFor(() =>
      view.text().includes("Chưa kiểm tra được các mục đã chọn."),
    );
    assert.equal(readCalls, 5);
    assert.equal(deletedBatches.length, 3);

    view
      .find((n) => n.type === "button" && n.text().trim() === "Thử lại")
      .props.onClick();
    await view.flush();
    await view.waitFor(() => deletedBatches.length === 4);
    assert.equal(readCalls, 6);
    assert.deepEqual(deletedBatches[3], [
      { id: "c2", label: "Hồ sơ #C2000000", revision: 2 },
    ]);

    // 5. When full-page auto countAll is already in flight, pressing Delete joins it without a duplicate call.
    listApi.toggle([c3, c4], true);
    await view.flush();
    deferRead = true;
    allResults = [c3, c4, c6];
    view.rerender({
      page: [{ ...c3 }, { ...c4 }],
      pageKey: "cursor-2",
      hasMorePages: true,
    });
    await view.flush();
    assert.equal(listApi.all.kind, "counting");
    assert.equal(readCalls, 7);
    assert.equal(deleteButton(view)?.props.disabled, false);

    deleteButton(view).props.onClick();
    await view.flush();
    assert.equal(readCalls, 7);
    assert.equal(deleteButton(view)?.text().trim(), "Đang kiểm tra…");
    assert.equal(deleteButton(view)?.props.disabled, true);
    assert.equal(deletedBatches.length, 4);

    deferRead = false;
    releaseRead();
    releaseRead = null;
    await view.waitFor(() => deletedBatches.length === 5);
    assert.deepEqual(
      deletedBatches[4].map((item) => item.id),
      ["c3", "c4"],
    );

    // 6. If all selected off-page items vanished, Delete reconciles them away and does not open the dialog.
    listApi.clear();
    await view.flush();
    view.rerender({ page: [c1, c2], pageKey: null, hasMorePages: true });
    await view.flush();
    listApi.toggle([c1], true);
    await view.flush();
    view.rerender({ page: [c3, c4], pageKey: "cursor-2", hasMorePages: true });
    await view.flush();
    allResults = [c3, c4];

    deleteButton(view).props.onClick();
    await view.flush();
    await view.waitFor(() => listApi.all.kind === "ready");
    assert.equal(listApi.selection.size, 0);
    assert.equal(deletedBatches.length, 5);
  } finally {
    releaseRead?.();
    view.unmount();
  }
});

test("nguoi-2: useSelection preserves page 1 selection across null loading transitions to page 2 and back", async () => {
  let listApi = null;
  function Probe({ page, pageKey }) {
    const list = useSelection(
      "scope-nguoi-2",
      async () => ({ items: [], next_after: null }),
      page,
      pageKey,
    );
    listApi = list;
    return h(
      "div",
      null,
      list
        .targets()
        .map((item) => item.id)
        .join(","),
    );
  }

  const c1 = { id: "c1", label: "Ứng viên 1", revision: 1 };
  const c2 = { id: "c2", label: "Ứng viên 2", revision: 1 };
  const c3 = { id: "c3", label: "Ứng viên 3", revision: 1 };
  const c4 = { id: "c4", label: "Ứng viên 4", revision: 1 };

  const view = mount(Probe, { page: [c1, c2], pageKey: null });
  try {
    listApi.toggle([c1, c2], true);
    await view.flush();
    assert.deepEqual(
      listApi.targets().map((item) => item.id),
      ["c1", "c2"],
    );

    // Step 1: page 2 loading (page=null paired with new pageKey).
    view.rerender({ page: null, pageKey: "cursor-2" });
    await view.flush();
    assert.deepEqual(
      listApi.targets().map((item) => item.id),
      ["c1", "c2"],
    );

    // Step 2: page 2 loaded.
    view.rerender({ page: [c3, c4], pageKey: "cursor-2" });
    await view.flush();
    assert.deepEqual(
      listApi.targets().map((item) => item.id),
      ["c1", "c2"],
    );

    // Step 3: returning to page 1 (loading then loaded).
    view.rerender({ page: null, pageKey: null });
    await view.flush();
    view.rerender({ page: [c1, c2], pageKey: null });
    await view.flush();
    assert.deepEqual(
      listApi.targets().map((item) => item.id),
      ["c1", "c2"],
    );
  } finally {
    view.unmount();
  }
});

test("nguoi-10: CandidateWorkspace uses server-returned effective constraints when selecting all across pages", async () => {
  const { CandidateWorkspace } = loadTsxModule(
    "apps/desktop/src/candidates/workspace.tsx",
  );
  const { clearScreenMemory } = loadTsxModule(
    "apps/desktop/src/screen-memory.ts",
  );

  const effectiveConstraints = {
    version: "synthetic-resource-v1",
    name_characters: 200,
    email_characters: 254,
    phone_characters: 64,
    source_characters: 2000,
    reason_characters: 1000,
    page_size: 20,
    max_page_size: 50,
    search_characters: 40,
    duplicate_limit: 3,
  };
  const makeCandidate = (id, name) => ({
    id,
    scope_id: `${id}-scope`,
    revision: 1,
    privacy_epoch: `${id}-epoch`,
    display_name: name,
    email: `${id}@example.invalid`,
    phone: null,
    source_kind: "staff_entry",
    source_description: "Hồ sơ mẫu",
    policy_pins: [],
    consent_expires_at: "2099-01-01T00:00:00Z",
    consent_status: "active",
    archived_at: null,
    consent_max_seconds: null,
    eligibility: {
      can_edit: true,
      can_archive: true,
      can_restore: false,
      can_withdraw: true,
      can_renew: false,
      can_request_erasure: true,
      actual_erasure: "later_owner_required",
    },
    score: null,
  });
  const c1 = makeCandidate(
    "00000000-0000-4000-8000-000000000011",
    "Nguyễn Văn Một",
  );
  const c2 = makeCandidate(
    "00000000-0000-4000-8000-000000000012",
    "Trần Thị Hai",
  );
  const c3 = makeCandidate(
    "00000000-0000-4000-8000-000000000013",
    "Lê Hoàng Ba",
  );
  const identity = {
    instance_id: "00000000-0000-4000-8000-000000000001",
    tenant_id: "00000000-0000-4000-8000-000000000002",
    user_id: "00000000-0000-4000-8000-000000000003",
    session_id: "00000000-0000-4000-8000-000000000004",
    login_name: "admin",
    role: "admin",
    expires_at: "2099-01-01T00:00:00Z",
  };
  const candidateLimits = [];

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    response.setHeader("Content-Type", "application/json");
    if (url.pathname === "/staff/v1/access") {
      response.end(
        JSON.stringify({
          identity,
          permissions: ["candidate.read", "candidate.write", "staff.manage"],
        }),
      );
      return;
    }
    if (url.pathname === "/staff/v1/erasure/due") {
      response.end(JSON.stringify({ items: [], total: 0, files_pending: 0 }));
      return;
    }
    if (url.pathname === "/staff/v1/candidates/metadata") {
      response.end(
        JSON.stringify({
          policies: [],
          next_after: null,
          limit: 20,
          constraints: effectiveConstraints,
          source_kinds: ["staff_entry", "candidate_provided", "referral"],
          actual_erasure: "later_owner_required",
        }),
      );
      return;
    }
    if (url.pathname === "/staff/v1/candidates") {
      const limitParam = url.searchParams.get("limit");
      candidateLimits.push(limitParam);
      if (limitParam !== null && Number(limitParam) > 50) {
        response.statusCode = 422;
        response.end(
          JSON.stringify({
            code: "CANDIDATE_INPUT_INVALID",
            message: "Giới hạn vượt chính sách tài nguyên.",
            field: "limit",
            action: null,
            errors: [],
          }),
        );
        return;
      }
      const after = url.searchParams.get("after");
      if (after === c2.id) {
        response.end(
          JSON.stringify({
            items: [c3],
            next_after: null,
            limit: Number(limitParam ?? 20),
            constraints: effectiveConstraints,
          }),
        );
        return;
      }
      response.end(
        JSON.stringify({
          items: [c1, c2],
          next_after: c2.id,
          limit: Number(limitParam ?? 20),
          constraints: effectiveConstraints,
        }),
      );
      return;
    }
    response.statusCode = 404;
    response.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");

  clearScreenMemory();
  const session = new MemorySessionState({
    instanceId: identity.instance_id,
    realmKey: "realm-nguoi-10",
    mode: "standalone",
    origin: `http://127.0.0.1:${String(address.port)}`,
    timeoutMs: 2000,
  });
  session.accept(session.ticket(), {
    token: "synthetic-token",
    identity,
  });
  const client = candidateAdapter(session);
  const access = {
    configuration: {
      company_ui: {
        session_recheck_ms: 60_000,
      },
    },
  };

  const view = mount(CandidateWorkspace, {
    session,
    client,
    access,
    selectedId: null,
    onSelect: () => {},
    onOpenPositions: () => {},
    blocked: false,
  });
  try {
    await view.waitFor(
      () =>
        view.text().includes("Nguyễn Văn Một") &&
        view.text().includes("Trần Thị Hai"),
    );

    const searchInput = view.find(
      (n) =>
        n.type === "input" &&
        n.props["aria-label"] === "Tìm theo tên hoặc liên hệ",
    );
    assert.ok(searchInput);
    assert.equal(searchInput.props.maxLength, 40);

    const selectPageBox = view.find(
      (n) =>
        n.props.role === "checkbox" &&
        n.props["aria-label"] === "Chọn cả trang",
    );
    assert.ok(selectPageBox);
    selectPageBox.props.onClick();
    await view.flush();

    await view.waitFor(() => view.text().includes("Chọn tất cả 3 kết quả"));
    assert.equal(view.text().includes("Chưa đếm được toàn bộ kết quả."), false);

    const selectAllBtn = view.find(
      (n) => n.type === "button" && n.text().trim() === "Chọn tất cả 3 kết quả",
    );
    assert.ok(selectAllBtn);
    selectAllBtn.props.onClick();
    await view.flush();

    assert.ok(view.text().includes("Đã chọn 3"));
    assert.ok(view.text().includes("Xóa 3 ứng viên"));
    assert.deepEqual(candidateLimits, [null, "50", "50"]);
  } finally {
    view.unmount();
    clearScreenMemory();
    session.clear();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("useSelection marks selections off-page when page is null so SelectionBar reconciles before deleting", async () => {
  const c1 = { id: "c1", label: "Nguyễn Văn A", revision: 1 };
  const c2 = { id: "c2", label: "Trần Thị B", revision: 1 };
  let allResults = [c1, c2];
  let failCount = false;
  let readCalls = 0;
  let listApi = null;
  const deletedBatches = [];

  function Probe({ page, pageKey }) {
    const list = useSelection(
      "scope-null-page",
      async () => {
        readCalls += 1;
        if (failCount) throw new Error("LIST_UNAVAILABLE");
        return { items: allResults, next_after: null };
      },
      page,
      pageKey,
    );
    listApi = list;
    const pageSelected =
      page !== null &&
      page.length > 0 &&
      pageState(list.selection, page) === true;
    return h(SelectionBar, {
      list,
      noun: "ứng viên",
      pageSelected,
      hasMorePages: false,
      disabled: false,
      onDelete: (targets) => {
        deletedBatches.push(targets);
      },
    });
  }

  const deleteBtn = (view) =>
    view.find(
      (n) =>
        n.type === "button" &&
        (n.text().trim().startsWith("Xóa ") ||
          n.text().trim() === "Đang kiểm tra…"),
    );

  const view = mount(Probe, { page: [c1, c2], pageKey: null });
  try {
    assert.equal(listApi.hasOffPage, false);
    listApi.toggle([c1], true);
    await view.flush();
    assert.equal(listApi.hasOffPage, false);

    // Page reload fails -> page becomes null while c1 remains selected.
    view.rerender({ page: null, pageKey: null });
    await view.flush();
    assert.equal(listApi.hasOffPage, true);
    assert.equal(readCalls, 0);

    // Clicking Delete while server still fails blocks opening and reports error.
    allResults = [{ id: "c1", label: "Hồ sơ #C1000000", revision: 1 }, c2];
    failCount = true;
    deleteBtn(view).props.onClick();
    await view.flush();
    await view.waitFor(() =>
      view.text().includes("Chưa kiểm tra được các mục đã chọn."),
    );
    assert.equal(readCalls, 1);
    assert.equal(deletedBatches.length, 0);

    // Retry once server recovers -> reconciles masked label before calling onDelete.
    failCount = false;
    view
      .find((n) => n.type === "button" && n.text().trim() === "Thử lại")
      .props.onClick();
    await view.flush();
    await view.waitFor(() => deletedBatches.length === 1);
    assert.equal(readCalls, 2);
    assert.deepEqual(deletedBatches[0], [
      { id: "c1", label: "Hồ sơ #C1000000", revision: 1 },
    ]);

    // Clearing selection while page is null resets hasOffPage to false.
    listApi.clear();
    await view.flush();
    assert.equal(listApi.hasOffPage, false);
  } finally {
    view.unmount();
  }
});
