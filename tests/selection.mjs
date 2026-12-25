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
const { SelectionBar } = loadTsxModule(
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
    const list = useSelection(scopeKey, async () => ({
      items: [],
      next_after: null,
    }));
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
    const list = useSelection("scope-1", async () => {
      readCalls += 1;
      await new Promise((resolve) => {
        resolveRead = resolve;
      });
      return { items: allItems, next_after: null };
    });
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
