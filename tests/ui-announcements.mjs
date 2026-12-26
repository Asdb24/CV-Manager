import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { loadTsxModule, mount } from "./helpers/react-harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function resolveTsTarget(basePath) {
  for (const ext of [
    "",
    ".ts",
    ".tsx",
    ".js",
    ".mjs",
    "/index.tsx",
    "/index.ts",
  ]) {
    const candidate = basePath + ext;
    if (existsSync(candidate) && statSync(candidate).isFile())
      return pathToFileURL(candidate).href;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".css")) {
      return {
        url: "data:text/javascript,export default {};",
        shortCircuit: true,
      };
    }
    if (specifier === "@cv/ui") {
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/index.tsx"),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/ui/components/")) {
      const rel = specifier.slice("@cv/ui/components/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/components", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/ui/reference/")) {
      const rel = specifier.slice("@cv/ui/reference/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/reference", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/ui/lib/")) {
      const rel = specifier.slice("@cv/ui/lib/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/lib", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/api-client/")) {
      const rel = specifier.slice("@cv/api-client/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/api-client/src", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentFile = fileURLToPath(context.parentURL);
      if (!parentFile.includes(`${path.sep}node_modules${path.sep}`)) {
        const target = resolveTsTarget(
          path.resolve(path.dirname(parentFile), specifier),
        );
        if (target) return { url: target, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const filePath = fileURLToPath(url);
      if (!filePath.includes(`${path.sep}node_modules${path.sep}`)) {
        const source = readFileSync(filePath, "utf8");
        const { outputText } = ts.transpileModule(source, {
          fileName: filePath,
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
          },
        });
        return { format: "module", source: outputText, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const {
  ANNOUNCEMENT_BODY_MAX_CHARS,
  ANNOUNCEMENT_TITLE_MAX_CHARS,
  classifyAnnouncementError,
  isStrictlyOlderAnnouncement,
  mergeAnnouncements,
  nextFocusTargetAfterAnnouncementRemoval,
  prependFreshAnnouncements,
  reconcileFirstAnnouncementPage,
  resolvePublishOperation,
  validateAnnouncementBody,
  validateAnnouncementTitle,
} = await import("../apps/desktop/src/announcements/model.ts");
const { AnnouncementsWorkspaceView } =
  await import("../apps/desktop/src/announcements/workspace.tsx");
const { createAnnouncementsController } =
  await import("../apps/desktop/src/announcements/controller.ts");
const { UIProvider } = await import("@cv/ui");

function makeAnnouncement(overrides = {}) {
  return {
    id: "ann-1",
    title: "Thông báo lịch họp tuần",
    body: "Nội dung chi tiết thông báo.\nVui lòng xác nhận đã đọc.",
    author_id: "u-admin",
    author_login_name: "admin.one",
    created_at: "2026-12-15T09:00:00Z",
    archived_at: null,
    read_at: null,
    read_count: 1,
    recipient_count: 3,
    ...overrides,
  };
}

test("announcement title & body validators match server single-line and multiline rules", () => {
  assert.equal(validateAnnouncementTitle("  \t ").reason, "empty");
  assert.equal(
    validateAnnouncementTitle("Dòng 1\nDòng 2").reason,
    "forbidden_char",
  );
  assert.equal(validateAnnouncementTitle("Có\ttab").reason, "forbidden_char");
  assert.equal(
    validateAnnouncementTitle("ZWJ 👨\u200D👩").reason,
    "forbidden_char",
  );
  assert.equal(
    validateAnnouncementTitle("ZWSP \u200B").reason,
    "forbidden_char",
  );

  const maxTitle = "A".repeat(ANNOUNCEMENT_TITLE_MAX_CHARS);
  assert.equal(validateAnnouncementTitle(maxTitle).ok, true);
  assert.equal(validateAnnouncementTitle(`${maxTitle}A`).reason, "too_long");

  const bodyOk = validateAnnouncementBody("  Dòng 1\r\nDòng 2\tổn  ");
  assert.equal(bodyOk.ok, true);
  if (bodyOk.ok) assert.equal(bodyOk.text, "Dòng 1\nDòng 2\tổn");

  const maxBody = "😀".repeat(ANNOUNCEMENT_BODY_MAX_CHARS);
  assert.equal(validateAnnouncementBody(maxBody).ok, true);
  assert.equal(validateAnnouncementBody(`${maxBody}😀`).reason, "too_long");
  assert.equal(
    validateAnnouncementBody("Hidden \u200D test").reason,
    "forbidden_char",
  );
  assert.equal(
    validateAnnouncementBody("Hidden \u200B test").reason,
    "forbidden_char",
  );
});

test("resolvePublishOperation, mergeAnnouncements and error classification behave consistently", () => {
  let n = 0;
  const makeKey = () => `k-${++n}`;
  const op1 = resolvePublishOperation(null, "Tiêu đề", "Nội dung", makeKey);
  assert.equal(op1.key, "k-1");
  assert.equal(
    resolvePublishOperation(op1, "Tiêu đề", "Nội dung", makeKey).key,
    "k-1",
  );
  assert.equal(
    resolvePublishOperation(op1, "Tiêu đề mới", "Nội dung", makeKey).key,
    "k-2",
  );

  const merged = mergeAnnouncements(
    [makeAnnouncement({ id: "a1" }), makeAnnouncement({ id: "a2" })],
    [
      makeAnnouncement({ id: "a2", read_at: "2026-12-15T10:00:00Z" }),
      makeAnnouncement({ id: "a3" }),
    ],
  );
  assert.deepEqual(
    merged.map((x) => x.id),
    ["a1", "a2", "a3"],
  );
  assert.equal(merged[1].read_at, "2026-12-15T10:00:00Z");

  // prependFreshAnnouncements keeps fresh server page data over stale local records (#3).
  const refreshed = prependFreshAnnouncements(
    [
      makeAnnouncement({ id: "a3", title: "Mới nhất" }),
      makeAnnouncement({
        id: "a2",
        read_count: 5,
        read_at: "2026-12-16T00:00:00Z",
      }),
    ],
    [
      makeAnnouncement({ id: "a2", read_count: 1, read_at: null }),
      makeAnnouncement({ id: "a1", read_count: 2 }),
    ],
  );
  assert.deepEqual(
    refreshed.map((x) => x.id),
    ["a3", "a2", "a1"],
  );
  assert.equal(refreshed[1].read_count, 5);
  assert.equal(refreshed[1].read_at, "2026-12-16T00:00:00Z");

  // reconcileFirstAnnouncementPage drops deleted/archived item E2 inside page 1 cutoff while keeping strictly older tail (Round 2 New #8).
  const e1 = makeAnnouncement({
    id: "e-1",
    created_at: "2026-12-15T10:00:00Z",
  });
  const e2Deleted = makeAnnouncement({
    id: "e-2",
    created_at: "2026-12-15T09:00:00Z",
  });
  const e3 = makeAnnouncement({
    id: "e-3",
    created_at: "2026-12-15T08:00:00Z",
  });
  const e4 = makeAnnouncement({
    id: "e-4",
    created_at: "2026-12-15T07:00:00Z",
  });
  const n1 = makeAnnouncement({
    id: "n-1",
    created_at: "2026-12-15T11:00:00Z",
  });
  const pruned = reconcileFirstAnnouncementPage(
    [n1, e1, e3],
    [e1, e2Deleted, e3, e4],
    true,
  );
  assert.deepEqual(
    pruned.map((x) => x.id),
    ["n-1", "e-1", "e-3", "e-4"],
  );
  assert.deepEqual(
    reconcileFirstAnnouncementPage([n1, e1], [e1, e4], false).map((x) => x.id),
    ["n-1", "e-1"],
  );

  const err404 = classifyAnnouncementError(404, "ANNOUNCEMENT_NOT_FOUND");
  assert.equal(err404.kind, "deleted_retry");
  assert.equal(err404.clearIdempotencyKey, true);
  assert.equal(classifyAnnouncementError(403, "FORBIDDEN").kind, "forbidden");
  const err503 = classifyAnnouncementError(503, null);
  assert.equal(err503.clearIdempotencyKey, false);
  assert.equal(
    err503.message,
    "Chưa thực hiện được. Nội dung vẫn còn, hãy thử lại.",
  );
});

function renderAnnouncements(props) {
  return renderToStaticMarkup(
    React.createElement(
      UIProvider,
      { appearance: "reference" },
      React.createElement(AnnouncementsWorkspaceView, props),
    ),
  );
}

test("AnnouncementsWorkspaceView renders staff, admin, states, receipts/actions and pagination labels", () => {
  const deniedHtml = renderAnnouncements({
    accessState: "denied",
    canManage: false,
    includeArchived: false,
    blocked: false,
    listState: "ready",
    listError: "",
    items: [],
    hasMore: false,
    loadingMore: false,
    markingId: null,
    compose: { title: "", body: "", submitting: false, error: "" },
  });
  assert.match(deniedHtml, /chưa được cấp quyền/u);

  const staffHtml = renderAnnouncements({
    accessState: "ready",
    canManage: false,
    includeArchived: false,
    blocked: false,
    listState: "ready",
    listError: "",
    items: [
      makeAnnouncement({ id: "u1", read_at: null }),
      makeAnnouncement({
        id: "u2",
        read_at: "2026-12-15T10:00:00Z",
        title: "Thông báo đã xem",
      }),
    ],
    hasMore: true,
    loadingMore: false,
    markingId: null,
    compose: { title: "", body: "", submitting: false, error: "" },
    actions: { onLoadMore: () => {} },
  });
  assert.doesNotMatch(staffHtml, /Đăng thông báo mới/u);
  assert.doesNotMatch(staffHtml, /Xem ai đã đọc/u);
  assert.doesNotMatch(staffHtml, /Lưu trữ/u);
  assert.doesNotMatch(staffHtml, /Xóa vĩnh viễn/u);
  assert.doesNotMatch(staffHtml, /Hiện thông báo đã lưu trữ/u);
  assert.doesNotMatch(staffHtml, /announcements-toolbar/u);
  assert.match(staffHtml, /<button[^>]*>\s*Đã đọc\s*<\/button>/u);
  assert.match(staffHtml, /Đã đọc lúc/u);
  assert.match(staffHtml, /Xem thông báo cũ hơn/u);

  const blockedAdminHtml = renderAnnouncements({
    accessState: "ready",
    canManage: true,
    includeArchived: false,
    blocked: true,
    listState: "ready",
    listError: "",
    items: [makeAnnouncement()],
    hasMore: false,
    loadingMore: false,
    markingId: null,
    compose: { title: "Tin bị chặn", body: "", submitting: false, error: "" },
  });
  assert.match(blockedAdminHtml, /Mất kết nối máy chủ/u);

  const adminHtml = renderAnnouncements({
    accessState: "ready",
    canManage: true,
    includeArchived: true,
    blocked: false,
    listState: "ready",
    listError: "",
    items: [makeAnnouncement()],
    hasMore: false,
    loadingMore: false,
    markingId: null,
    compose: {
      title: "Tin mới",
      body: "Nội dung mới",
      submitting: false,
      error: "",
    },
  });
  assert.match(adminHtml, /Đăng thông báo mới/u);
  assert.match(adminHtml, /Hiện thông báo đã lưu trữ/u);
  assert.match(adminHtml, /Xem ai đã đọc/u);
  assert.match(adminHtml, /Lưu trữ/u);
  assert.match(adminHtml, /Xóa vĩnh viễn/u);
  assert.match(adminHtml, /1\/3 người đã đọc/u);
  const headingMatch = /<h2\b([^>]*)>Danh sách thông báo chung<\/h2>/u.exec(
    adminHtml,
  );
  assert.ok(headingMatch, "list heading h2 must render");
  assert.match(headingMatch[1], /\btabindex="-1"/u);
  assert.match(headingMatch[1], /\bfocus:not-sr-only\b/u);
  assert.doesNotMatch(adminHtml, /class="sr-only"/u);

  const emptyComposeHtml = renderAnnouncements({
    accessState: "ready",
    canManage: true,
    includeArchived: false,
    blocked: false,
    listState: "ready",
    listError: "",
    items: [],
    hasMore: false,
    loadingMore: false,
    markingId: null,
    compose: { title: "", body: "", submitting: false, error: "" },
  });
  assert.match(emptyComposeHtml, /Đăng thông báo mới/u);
  assert.match(emptyComposeHtml, /aria-expanded="false"/u);
  assert.doesNotMatch(
    emptyComposeHtml,
    /Nhập tiêu đề và nội dung để đăng thông báo\./u,
  );

  const errorHtml = renderAnnouncements({
    accessState: "ready",
    canManage: false,
    includeArchived: false,
    blocked: false,
    listState: "error",
    listError: "Lỗi tải",
    items: [],
    hasMore: false,
    loadingMore: false,
    markingId: null,
    compose: { title: "", body: "", submitting: false, error: "" },
    actions: { onRetryList: () => {} },
  });
  assert.match(errorHtml, /Thử lại/u);

  // When items exist and refresh/reload fails, both inline error and existing card must stay visible (#24) and exact button text matches (#26).
  const errorWithItemsHtml = renderAnnouncements({
    accessState: "ready",
    canManage: false,
    includeArchived: false,
    blocked: false,
    listState: "error",
    listError: "Chưa tải được danh sách thông báo chung.",
    items: [makeAnnouncement({ id: "ann-keep", read_at: null })],
    hasMore: false,
    loadingMore: false,
    markingId: null,
    compose: { title: "", body: "", submitting: false, error: "" },
    actions: { onRetryList: () => {}, onRefresh: () => {} },
  });
  assert.match(
    errorWithItemsHtml,
    /Chưa tải được danh sách thông báo chung\./u,
  );
  assert.match(errorWithItemsHtml, /Thông báo lịch họp tuần/u);
  assert.match(errorWithItemsHtml, /<button[^>]*>Đã đọc<\/button>/u);
  assert.match(errorWithItemsHtml, /<button[^>]*>Tải lại<\/button>/u);
});

test("nextFocusTargetAfterAnnouncementRemoval and classifyAnnouncementError 409 match contract", () => {
  const list = [
    makeAnnouncement({ id: "a-1" }),
    makeAnnouncement({ id: "a-2" }),
    makeAnnouncement({ id: "a-3" }),
  ];
  assert.deepEqual(nextFocusTargetAfterAnnouncementRemoval(list, "a-2"), {
    kind: "announcement",
    id: "a-3",
  });
  assert.deepEqual(nextFocusTargetAfterAnnouncementRemoval(list, "a-3"), {
    kind: "announcement",
    id: "a-2",
  });
  assert.deepEqual(nextFocusTargetAfterAnnouncementRemoval([list[0]], "a-1"), {
    kind: "heading",
  });
  assert.match(classifyAnnouncementError(409, null).message, /nội dung khác/u);
});

test("createAnnouncementsController handles filter reset, unread-triggered refresh, compose 403 isolation, markRead 404 removal, blocked guard, and last-page focus", async () => {
  const calls = {
    list: [],
    create: [],
    markRead: [],
    archive: [],
  };
  let nextListError = null;
  let resolveNextList = null;
  let nextMarkReadError = null;
  let nextCreateError = null;
  let keyCounter = 0;

  let firstDeferred = null;
  const page1Active = [
    makeAnnouncement({ id: "a-1", title: "Tin 1" }),
    makeAnnouncement({
      id: "a-2",
      title: "Tin 2",
      read_at: "2026-12-15T10:00:00Z",
    }),
  ];

  const client = {
    async list(options) {
      calls.list.push(options);
      if (nextListError) {
        const err = nextListError;
        nextListError = null;
        throw err;
      }
      if (resolveNextList === "wait") {
        return new Promise((resolve) => {
          resolveNextList = resolve;
        });
      }
      if (firstDeferred && options.includeArchived) {
        const d = firstDeferred;
        firstDeferred = null;
        return d.promise;
      }
      if (options.before) {
        return {
          items: [makeAnnouncement({ id: "a-older-1", title: "Tin cũ" })],
          has_more: false,
          next_before: null,
        };
      }
      if (options.includeArchived) {
        return {
          items: [
            makeAnnouncement({
              id: "arch-1",
              title: "Lưu trữ 1",
              archived_at: "2026-12-15T11:00:00Z",
            }),
          ],
          has_more: false,
          next_before: null,
        };
      }
      return {
        items: page1Active,
        has_more: true,
        next_before: { at: "2026-12-15T08:00:00Z", id: "a-2" },
      };
    },
    async create(payload, key) {
      calls.create.push({ payload, key });
      if (nextCreateError) {
        const err = nextCreateError;
        nextCreateError = null;
        throw err;
      }
      return {
        announcement: makeAnnouncement({
          id: "a-new",
          title: payload.title,
          body: payload.body,
        }),
      };
    },
    async markRead(id) {
      calls.markRead.push(id);
      if (nextMarkReadError) {
        const err = nextMarkReadError;
        nextMarkReadError = null;
        throw err;
      }
      return makeAnnouncement({ id, read_at: "2026-12-16T00:00:00Z" });
    },
    async listReceipts() {
      return { items: [] };
    },
    async archive() {
      return {
        announcement: makeAnnouncement({
          id: "a-2",
          archived_at: "2026-12-16T01:00:00Z",
        }),
      };
    },
    async remove() {
      return { deleted: true, announcement_id: "a-2" };
    },
  };

  let state = null;
  let unreadRefreshes = 0;
  const focusedIds = [];
  const removalFocusTargets = [];
  let resolveArchivedDeferred;
  firstDeferred = {
    promise: new Promise((r) => {
      resolveArchivedDeferred = r;
    }),
  };

  const ctrl = createAnnouncementsController({
    client,
    newIdempotencyKey: () => `ak-${++keyCounter}`,
    onStateChange: (s) => {
      state = s;
    },
    onUnreadChanged: () => {
      unreadRefreshes += 1;
    },
    onFocusAnnouncement: (id) => {
      focusedIds.push(id);
    },
    onFocusAfterRemoval: (t) => {
      removalFocusTargets.push(t);
    },
  });

  ctrl.syncContext({
    authority: "auth-a",
    accessState: "ready",
    canRead: true,
    canManage: true,
    blocked: false,
    unreadAnnouncementsCount: 1,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.items.length, 2);
  assert.equal(state.hasMore, true);

  // Load more passes { at, id } cursor and reaches end -> focuses first newly appended item (#26).
  await ctrl.loadMore(true);
  assert.equal(state.items.length, 3);
  assert.deepEqual(calls.list[1]?.before, {
    at: "2026-12-15T08:00:00Z",
    id: "a-2",
  });
  assert.deepEqual(focusedIds, ["a-older-1"]);

  // Unread announcements count bump triggers background refresh (#20/#32).
  const listBeforeUnreadBump = calls.list.length;
  ctrl.syncContext({
    authority: "auth-a",
    accessState: "ready",
    canRead: true,
    canManage: true,
    blocked: false,
    unreadAnnouncementsCount: 2,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.list.length, listBeforeUnreadBump + 1);

  // Manual refresh failure preserves items and sets listState="error" (#24).
  nextListError = Object.assign(new Error("down"), { status: 503, code: null });
  ctrl.refresh();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.listState, "error");
  assert.ok(state.items.length >= 2);

  // Publish 403 sets compose.error without duplicating into state.notice (#22).
  ctrl.setTitle("Thông báo thử");
  ctrl.setBody("Nội dung thử");
  nextCreateError = Object.assign(new Error("forbidden"), {
    status: 403,
    code: null,
  });
  await ctrl.publish();
  assert.notEqual(state.compose.error, "");
  assert.equal(state.notice, "");

  // Successful publish when listState="error" keeps error state until background sync succeeds (#9).
  const listBeforePublishSync = calls.list.length;
  resolveNextList = "wait";
  await ctrl.publish();
  assert.equal(state.publishStatus, "Đã đăng thông báo.");
  assert.equal(state.compose.title, "");
  assert.equal(state.listState, "error");
  assert.equal(calls.list.length, listBeforePublishSync + 1);
  resolveNextList({
    items: page1Active,
    has_more: true,
    next_before: { at: "2026-12-15T08:00:00Z", id: "a-2" },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.listState, "ready");
  assert.ok(unreadRefreshes >= 1);

  // Unread decrease after markRead does NOT trigger list refresh loop (#14).
  const listBeforeUnreadDrop = calls.list.length;
  ctrl.syncContext({
    authority: "auth-a",
    accessState: "ready",
    canRead: true,
    canManage: true,
    blocked: false,
    unreadAnnouncementsCount: 1,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.list.length, listBeforeUnreadDrop);

  // markRead 404 removes missing card and focuses next target (#21).
  nextMarkReadError = Object.assign(new Error("gone"), {
    status: 404,
    code: "ANNOUNCEMENT_NOT_FOUND",
  });
  await ctrl.markRead(state.items.find((x) => x.id === "a-1"));
  assert.equal(
    state.items.some((x) => x.id === "a-1"),
    false,
  );
  assert.equal(removalFocusTargets.length, 1);

  // Blocked guard refuses destructive action without hitting client (#23).
  ctrl.syncContext({
    authority: "auth-a",
    accessState: "ready",
    canRead: true,
    canManage: true,
    blocked: true,
    unreadAnnouncementsCount: 2,
  });
  const blockedRes = await ctrl.confirmArchiveOrDelete(
    "delete",
    state.items[0],
  );
  assert.equal(blockedRes.ok, false);

  // Filter switch immediately clears stale items, hasMore, and notice (#19).
  ctrl.syncContext({
    authority: "auth-a",
    accessState: "ready",
    canRead: true,
    canManage: true,
    blocked: false,
    unreadAnnouncementsCount: 2,
  });
  ctrl.setIncludeArchived(true);
  assert.equal(state.items.length, 0);
  assert.equal(state.hasMore, false);
  assert.equal(state.listState, "loading");
  resolveArchivedDeferred({
    items: [
      makeAnnouncement({ id: "arch-1", archived_at: "2026-12-16T00:00:00Z" }),
    ],
    has_more: false,
    next_before: null,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.items[0]?.id, "arch-1");
  ctrl.dispose();
});

test("createAnnouncementsController handles concurrent refreshBackground + loadMore (#1/#3), publish retries (#11), markRead, archive/delete, and !canManage guard", async () => {
  let keyCounter = 0;
  let createMode = "503";
  let archiveMode = "503";
  let resolveLoadMore = null;
  let resolveBackground = null;
  let resolveCreate = null;
  const createCalls = [];
  const archiveCalls = [];
  const removeCalls = [];
  let unreadChanges = 0;
  let state = null;
  let staffCtrlState = null;

  const client = {
    async list(options) {
      if (options.before) {
        return new Promise((resolve) => {
          resolveLoadMore = resolve;
        });
      }
      if (resolveBackground === "wait") {
        return new Promise((resolve) => {
          resolveBackground = resolve;
        });
      }
      return {
        items: [
          makeAnnouncement({ id: "a-2", title: "Tin 2", read_count: 1 }),
          makeAnnouncement({ id: "a-1", title: "Tin 1", read_at: null }),
        ],
        has_more: true,
        next_before: { at: "2026-12-15T08:00:00Z", id: "a-1" },
      };
    },
    async create(payload, key) {
      createCalls.push({ payload, key });
      if (createMode === "503") {
        throw Object.assign(new Error("down"), { status: 503, code: null });
      }
      if (createMode === "404") {
        throw Object.assign(new Error("gone"), {
          status: 404,
          code: "ANNOUNCEMENT_NOT_FOUND",
        });
      }
      if (resolveCreate === "wait") {
        return new Promise((resolve) => {
          resolveCreate = resolve;
        });
      }
      return {
        announcement: makeAnnouncement({
          id: "a-created",
          title: payload.title,
          body: payload.body,
        }),
      };
    },
    async markRead(id) {
      return makeAnnouncement({
        id,
        title: "Tin 1",
        read_at: "2026-12-16T02:00:00Z",
        read_count: 2,
      });
    },
    async listReceipts() {
      return { items: [] };
    },
    async archive(id, key) {
      archiveCalls.push({ id, key });
      if (archiveMode === "503") {
        throw Object.assign(new Error("down"), { status: 503, code: null });
      }
      return {
        announcement: makeAnnouncement({
          id,
          archived_at: "2026-12-16T03:00:00Z",
        }),
      };
    },
    async remove(id, key) {
      removeCalls.push({ id, key });
      throw Object.assign(new Error("gone"), {
        status: 404,
        code: "ANNOUNCEMENT_NOT_FOUND",
      });
    },
  };

  const ctrl = createAnnouncementsController({
    client,
    newIdempotencyKey: () => `ak-${++keyCounter}`,
    onStateChange: (s) => {
      state = s;
    },
    onUnreadChanged: () => {
      unreadChanges += 1;
    },
  });

  ctrl.syncContext({
    authority: "auth-b",
    accessState: "ready",
    canRead: true,
    canManage: true,
    blocked: false,
    unreadAnnouncementsCount: 0,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.items.length, 2);

  // Start loadMore AND concurrently resolve refreshBackground while loadMore is in flight (#1/#3).
  resolveBackground = "wait";
  const loadMorePromise = ctrl.loadMore(false);
  assert.equal(state.loadingMore, true);
  const bgPromise = ctrl.refreshBackground();
  assert.equal(typeof resolveBackground, "function");
  resolveBackground({
    items: [
      makeAnnouncement({ id: "a-top", title: "Tin đầu bảng" }),
      makeAnnouncement({
        id: "a-2",
        title: "Tin 2",
        read_count: 5,
        read_at: "2026-12-16T01:00:00Z",
      }),
      makeAnnouncement({ id: "a-1", title: "Tin 1", read_at: null }),
    ],
    has_more: true,
    next_before: { at: "2026-12-15T08:00:00Z", id: "a-1" },
  });
  await bgPromise;
  resolveLoadMore({
    items: [
      makeAnnouncement({
        id: "a-older-1",
        title: "Tin cũ 1",
        created_at: "2026-12-15T07:00:00Z",
      }),
    ],
    has_more: true,
    next_before: { at: "2026-12-15T07:00:00Z", id: "a-older-1" },
  });
  await loadMorePromise;
  assert.equal(state.loadingMore, false);
  assert.equal(
    state.items.some((x) => x.id === "a-older-1"),
    true,
  );
  // Second refreshBackground after usedLoadMore === true preserves fresh server read_count & loaded tail (#3).
  resolveBackground = "wait";
  const bg2Promise = ctrl.refreshBackground();
  resolveBackground({
    items: [
      makeAnnouncement({ id: "a-top-2", title: "Tin mới 2" }),
      makeAnnouncement({
        id: "a-2",
        title: "Tin 2",
        read_count: 9,
        read_at: "2026-12-16T01:00:00Z",
      }),
      makeAnnouncement({ id: "a-1", title: "Tin 1", read_at: null }),
    ],
    has_more: true,
    next_before: { at: "2026-12-15T08:00:00Z", id: "a-1" },
  });
  await bg2Promise;
  assert.equal(state.items[0].id, "a-top-2");
  assert.equal(state.items.find((x) => x.id === "a-2")?.read_count, 9);
  assert.equal(
    state.items.some((x) => x.id === "a-older-1"),
    true,
  );

  // publish 503 keeps key; 404 rotates key; setTitle/setBody ignored while submitting (#11).
  ctrl.setTitle("Tiêu đề 1");
  ctrl.setBody("Nội dung 1");
  await ctrl.publish();
  assert.equal(createCalls[0].key, "ak-1");
  createMode = "404";
  await ctrl.publish();
  assert.equal(createCalls[1].key, "ak-1");
  createMode = "ok";
  resolveCreate = "wait";
  const pendingPub = ctrl.publish();
  ctrl.setTitle("Ghi đè lúc đang gửi");
  ctrl.setBody("Nội dung ghi đè");
  assert.equal(state.compose.title, "Tiêu đề 1");
  resolveCreate({
    announcement: makeAnnouncement({ id: "a-created", title: "Tiêu đề 1" }),
  });
  await pendingPub;
  assert.equal(createCalls[2].key, "ak-2");
  assert.equal(state.compose.title, "");

  // markRead success updates read_at, read_count, and unread listener.
  const unreadTarget = state.items.find((x) => x.id === "a-1");
  const prevUnreadCalls = unreadChanges;
  await ctrl.markRead(unreadTarget);
  assert.equal(
    state.items.find((x) => x.id === "a-1")?.read_at,
    "2026-12-16T02:00:00Z",
  );
  assert.ok(unreadChanges > prevUnreadCalls);

  // confirmArchiveOrDelete 503 preserves item & key; retry removes item; delete 404 cleans item.
  const archTarget = state.items.find((x) => x.id === "a-2");
  const archFail = await ctrl.confirmArchiveOrDelete("archive", archTarget);
  assert.equal(archFail.ok, false);
  assert.equal(archiveCalls[0].key, "ak-3");
  assert.equal(
    state.items.some((x) => x.id === "a-2"),
    true,
  );
  archiveMode = "ok";
  const archOk = await ctrl.confirmArchiveOrDelete("archive", archTarget);
  assert.equal(archOk.ok, true);
  assert.equal(archOk.removed, true);
  assert.equal(archiveCalls[1].key, "ak-3");
  assert.equal(
    state.items.some((x) => x.id === "a-2"),
    false,
  );

  const delTarget = state.items.find((x) => x.id === "a-1");
  const del404 = await ctrl.confirmArchiveOrDelete("delete", delTarget);
  assert.equal(del404.ok, true);
  assert.equal(del404.removed, true);
  assert.equal(
    state.items.some((x) => x.id === "a-1"),
    false,
  );
  ctrl.dispose();

  // !canManage refuses includeArchived=true toggle cleanly AND never passes includeArchived=true to client.list (#26).
  let lastStaffListOpts = null;
  const staffClient = {
    ...client,
    async list(options) {
      lastStaffListOpts = options;
      return { items: [], has_more: false, next_before: null };
    },
  };
  const staffCtrl = createAnnouncementsController({
    client: staffClient,
    onStateChange: (s) => {
      staffCtrlState = s;
    },
  });
  staffCtrl.syncContext({
    authority: "auth-staff",
    accessState: "ready",
    canRead: true,
    canManage: false,
    blocked: false,
    unreadAnnouncementsCount: 0,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(lastStaffListOpts?.includeArchived, false);
  staffCtrl.setIncludeArchived(true);
  assert.equal(staffCtrlState.includeArchived, false);
  staffCtrl.dispose();
});

test("createAnnouncementsController guards background refresh against concurrent publish/markRead (Round 2 New #7) and focuses archived card in includeArchived (#10)", async () => {
  let listCount = 0;
  let resolveBg = null;
  let removeCalled = false;
  let state = null;
  const a1 = makeAnnouncement({ id: "a-1", title: "Tin 1", read_at: null });
  const client = {
    async list() {
      listCount += 1;
      if (listCount === 2) {
        return new Promise((resolve) => {
          resolveBg = resolve;
        });
      }
      return {
        items: [
          makeAnnouncement({ id: "a-pub", title: "Mới đăng" }),
          makeAnnouncement({ ...a1, read_at: "2026-12-16T05:00:00Z" }),
        ],
        has_more: false,
        next_before: null,
      };
    },
    async create(payload) {
      return {
        announcement: makeAnnouncement({
          id: "a-pub",
          title: payload.title,
          body: payload.body,
        }),
      };
    },
    async markRead(id) {
      return makeAnnouncement({
        id,
        title: "Tin 1",
        read_at: "2026-12-16T05:00:00Z",
      });
    },
    async listReceipts() {
      return { items: [] };
    },
    async archive(id) {
      return {
        announcement: makeAnnouncement({
          id,
          archived_at: "2026-12-16T06:00:00Z",
        }),
      };
    },
    async remove() {
      removeCalled = true;
      return { deleted: true, announcement_id: "a-1" };
    },
  };

  const ctrl = createAnnouncementsController({
    client,
    onStateChange: (s) => {
      state = s;
    },
  });
  ctrl.syncContext({
    authority: "auth-race",
    accessState: "ready",
    canRead: true,
    canManage: true,
    blocked: false,
    unreadAnnouncementsCount: 0,
  });
  await new Promise((r) => setTimeout(r, 20));

  // Start stale background refresh, publish a new item while it is in flight, then resolve stale page without a-pub (#7).
  const bgPromise = ctrl.refreshBackground();
  ctrl.setTitle("Mới đăng");
  ctrl.setBody("Nội dung mới");
  await ctrl.publish();
  assert.equal(state.items[0].id, "a-pub");
  resolveBg({ items: [a1], has_more: false, next_before: null });
  await bgPromise;
  assert.equal(
    state.items.some((x) => x.id === "a-pub"),
    true,
  );
  assert.ok(listCount >= 3);

  // Blocked guard never calls client.remove (#26/#23).
  ctrl.syncContext({
    authority: "auth-race",
    accessState: "ready",
    canRead: true,
    canManage: true,
    blocked: true,
    unreadAnnouncementsCount: 0,
  });
  const blockedRes = await ctrl.confirmArchiveOrDelete("delete", a1);
  assert.equal(blockedRes.ok, false);
  assert.equal(removeCalled, false);

  // Archiving while includeArchived=true keeps card and focuses card target (#10).
  ctrl.syncContext({
    authority: "auth-race",
    accessState: "ready",
    canRead: true,
    canManage: true,
    blocked: false,
    unreadAnnouncementsCount: 0,
  });
  ctrl.setIncludeArchived(true);
  await new Promise((r) => setTimeout(r, 20));
  const archRes = await ctrl.confirmArchiveOrDelete("archive", state.items[0]);
  assert.equal(archRes.ok, true);
  assert.equal(archRes.removed, false);
  assert.deepEqual(archRes.focusTarget, {
    kind: "announcement",
    id: state.items[0].id,
  });
  ctrl.dispose();
});

test("a foreground refresh that started before a mutation drops its stale page, reloads, and still shows a failed reload", async () => {
  let listCount = 0;
  const pending = [];
  const a1 = makeAnnouncement({ id: "a-1", title: "Tin 1" });
  const client = {
    async list() {
      listCount += 1;
      if (listCount === 1) {
        return { items: [a1], has_more: false, next_before: null };
      }
      return new Promise((resolve, reject) => {
        pending.push({ resolve, reject });
      });
    },
    async create(payload) {
      return {
        announcement: makeAnnouncement({
          id: "a-pub",
          title: payload.title,
          body: payload.body,
        }),
      };
    },
  };
  const states = [];
  const ctrl = createAnnouncementsController({
    client,
    onStateChange: (s) => states.push(s),
  });
  ctrl.syncContext({
    authority: "auth-fg",
    accessState: "ready",
    canRead: true,
    canManage: true,
    blocked: false,
    unreadAnnouncementsCount: 0,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(
    states.at(-1).items.map((x) => x.id),
    ["a-1"],
  );

  // "Tải lại" starts, then a publish lands before the old page returns.
  ctrl.refresh();
  ctrl.setTitle("Mới đăng");
  ctrl.setBody("Nội dung mới");
  await ctrl.publish();
  const afterPublish = states.length;
  assert.equal(states.at(-1).items[0].id, "a-pub");

  pending.shift().resolve({ items: [a1], has_more: false, next_before: null });
  await new Promise((r) => setTimeout(r, 20));
  for (const s of states.slice(afterPublish)) {
    assert.equal(
      s.items.some((x) => x.id === "a-pub"),
      true,
      "the stale page must never hide the item just published",
    );
  }
  assert.equal(listCount, 3, "the refresh reloads once after the mutation");

  // The reload is still the user's refresh: a failure is shown, not hidden.
  pending.shift().reject(new Error("mạng lỗi"));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(
    states.at(-1).listError,
    "Chưa tải được danh sách thông báo chung.",
  );
  assert.equal(states.at(-1).refreshing, false);
  ctrl.dispose();
});

test("a background refresh during the first load-more keeps the page boundary and drops a stale older page", async () => {
  const at = (n) => `2026-12-15T0${n}:00:00Z`;
  const ann = (n) =>
    makeAnnouncement({ id: `a-${n}`, title: `Tin ${n}`, created_at: at(n) });
  const pendingOlder = [];
  const firstPages = [
    {
      items: [ann(6), ann(5)],
      has_more: true,
      next_before: { at: at(5), id: "a-5" },
    },
    // A new announcement moved the first-page boundary from a-5 to a-6.
    {
      items: [ann(7), ann(6)],
      has_more: true,
      next_before: { at: at(6), id: "a-6" },
    },
    // Older items were deleted elsewhere: everything now fits on one page.
    { items: [ann(7), ann(6)], has_more: false, next_before: null },
  ];
  const client = {
    async list(options) {
      if (options.before) {
        return new Promise((resolve) => pendingOlder.push(resolve));
      }
      return firstPages.shift();
    },
  };
  let state = null;
  const ctrl = createAnnouncementsController({
    client,
    onStateChange: (s) => {
      state = s;
    },
  });
  ctrl.syncContext({
    authority: "auth-boundary",
    accessState: "ready",
    canRead: true,
    canManage: false,
    blocked: false,
    unreadAnnouncementsCount: 0,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-6", "a-5"],
  );

  const more = ctrl.loadMore(false);
  await ctrl.refreshBackground();
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-7", "a-6", "a-5"],
    "the boundary item stays while the older page loads",
  );
  assert.equal(state.loadingMore, true);
  pendingOlder.shift()({
    items: [ann(4), ann(3)],
    has_more: true,
    next_before: { at: at(3), id: "a-3" },
  });
  await more;
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-7", "a-6", "a-5", "a-4", "a-3"],
    "no announcement is lost at the old boundary",
  );
  assert.equal(state.hasMore, true);

  // Second round: the refresh says the first page is the whole list, so an
  // older page read from the old cursor must not bring removed items back.
  const stale = ctrl.loadMore(false);
  await ctrl.refreshBackground();
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-7", "a-6"],
  );
  assert.equal(state.loadingMore, false);
  assert.equal(state.hasMore, false);
  pendingOlder.shift()({
    items: [ann(2), ann(1)],
    has_more: false,
    next_before: null,
  });
  await stale;
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-7", "a-6"],
  );
  assert.equal(state.hasMore, false);
  ctrl.dispose();
});

test("a background first page that shares no item with the shown history restarts pagination", async () => {
  const at = (n) => `2026-12-15T${String(n).padStart(2, "0")}:00:00Z`;
  const ann = (n) =>
    makeAnnouncement({ id: `a-${n}`, title: `Tin ${n}`, created_at: at(n) });
  const firstPages = [
    {
      items: [ann(4), ann(3)],
      has_more: true,
      next_before: { at: at(3), id: "a-3" },
    },
    // Five announcements arrived while the app was hidden: the fresh page
    // no longer reaches a-4, and a-7 sits between it and the shown history.
    {
      items: [ann(9), ann(8)],
      has_more: true,
      next_before: { at: at(8), id: "a-8" },
    },
  ];
  const olderCalls = [];
  const client = {
    async list(options) {
      if (options.before) {
        olderCalls.push(options.before.id);
        if (options.before.id === "a-3") {
          return {
            items: [ann(2), ann(1)],
            has_more: false,
            next_before: null,
          };
        }
        return {
          items: [ann(7), ann(6)],
          has_more: true,
          next_before: { at: at(6), id: "a-6" },
        };
      }
      return firstPages.shift();
    },
  };
  let state = null;
  const ctrl = createAnnouncementsController({
    client,
    onStateChange: (s) => {
      state = s;
    },
  });
  ctrl.syncContext({
    authority: "auth-boundary",
    accessState: "ready",
    canRead: true,
    canManage: false,
    blocked: false,
    unreadAnnouncementsCount: 0,
  });
  await new Promise((r) => setTimeout(r, 20));
  await ctrl.loadMore(false);
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-4", "a-3", "a-2", "a-1"],
  );
  assert.equal(state.hasMore, false);

  await ctrl.refreshBackground();
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-9", "a-8"],
    "a page with no shared item is not joined to the old history across a gap",
  );
  assert.equal(state.hasMore, true, "the items in the gap stay reachable");
  await ctrl.loadMore(false);
  assert.deepEqual(olderCalls, ["a-3", "a-8"]);
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-9", "a-8", "a-7", "a-6"],
  );
  ctrl.dispose();
});

test("announcement boundaries compare times to the microsecond before the id", () => {
  const older = makeAnnouncement({
    id: "ffffffff-0000-4000-8000-000000000000",
    created_at: "2026-12-15T08:00:00.123100Z",
  });
  const tail = makeAnnouncement({
    id: "00000000-0000-4000-8000-000000000000",
    created_at: "2026-12-15T08:00:00.123900Z",
  });
  assert.equal(
    isStrictlyOlderAnnouncement(older, tail),
    true,
    "older within the same millisecond, despite a larger id",
  );
  assert.equal(isStrictlyOlderAnnouncement(tail, older), false);
  const sameTimeSmallId = makeAnnouncement({
    id: "00000000-0000-4000-8000-000000000001",
    created_at: "2026-12-15T15:00:00.1239+07:00",
  });
  assert.equal(
    isStrictlyOlderAnnouncement(tail, sameTimeSmallId),
    true,
    "equal instants in other zones fall back to the id",
  );
  const kept = reconcileFirstAnnouncementPage([tail], [tail, older], true);
  assert.deepEqual(
    kept.map((x) => x.id),
    [tail.id, older.id],
    "an older item in the same millisecond is kept past the fresh page",
  );
});

test("a higher unread count during the first load reads the list again after it", async () => {
  const ann = (n) =>
    makeAnnouncement({
      id: `a-${n}`,
      title: `Tin ${n}`,
      created_at: `2026-12-15T0${n}:00:00Z`,
    });
  let releaseFirst = null;
  let listCalls = 0;
  const client = {
    async list() {
      listCalls += 1;
      if (listCalls === 1) {
        return new Promise((resolve) => {
          releaseFirst = resolve;
        });
      }
      return { items: [ann(2), ann(1)], has_more: false, next_before: null };
    },
  };
  let state = null;
  const ctrl = createAnnouncementsController({
    client,
    onStateChange: (s) => {
      state = s;
    },
  });
  const ctx = {
    authority: "auth-first-load-unread",
    accessState: "ready",
    canRead: true,
    canManage: false,
    blocked: false,
    unreadAnnouncementsCount: 0,
  };
  ctrl.syncContext(ctx);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(releaseFirst, "the first page was asked for");

  // Announcement 2 is published after the first request read the list; the
  // unread poll sees it before that request answers.
  ctrl.syncContext({ ...ctx, unreadAnnouncementsCount: 1 });
  releaseFirst({ items: [ann(1)], has_more: false, next_before: null });
  await new Promise((r) => setTimeout(r, 20));
  ctrl.syncContext({ ...ctx, unreadAnnouncementsCount: 1 });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(listCalls, 2, "the list is read once more, not dropped");
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-2", "a-1"],
    "the new announcement shows without a manual refresh",
  );
  ctrl.dispose();
});

test("an item published here does not join a fresh page to history it skipped", async () => {
  const at = (n) => `2026-12-15T${String(n).padStart(2, "0")}:00:00Z`;
  const ann = (n) =>
    makeAnnouncement({ id: `a-${n}`, title: `Tin ${n}`, created_at: at(n) });
  const firstPages = [
    {
      items: [ann(4), ann(3)],
      has_more: true,
      next_before: { at: at(3), id: "a-3" },
    },
    // Others published 5-8 while this page was not refreshed; this admin then
    // published 9. The fresh page reaches a-9 and a-8 only: 5-7 are unread.
    {
      items: [ann(9), ann(8)],
      has_more: true,
      next_before: { at: at(8), id: "a-8" },
    },
  ];
  const olderCalls = [];
  const client = {
    async list(options) {
      if (options.before) {
        olderCalls.push(options.before.id);
        if (options.before.id === "a-3") {
          return {
            items: [ann(2), ann(1)],
            has_more: false,
            next_before: null,
          };
        }
        return {
          items: [ann(7), ann(6)],
          has_more: true,
          next_before: { at: at(6), id: "a-6" },
        };
      }
      return firstPages.shift();
    },
    async create() {
      return { announcement: ann(9) };
    },
  };
  let state = null;
  const ctrl = createAnnouncementsController({
    client,
    onStateChange: (s) => {
      state = s;
    },
  });
  ctrl.syncContext({
    authority: "auth-boundary",
    accessState: "ready",
    canRead: true,
    canManage: true,
    blocked: false,
    unreadAnnouncementsCount: 0,
  });
  await new Promise((r) => setTimeout(r, 20));
  await ctrl.loadMore(false);
  ctrl.setTitle("Tin 9");
  ctrl.setBody("Nội dung 9");
  await ctrl.publish();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-9", "a-4", "a-3", "a-2", "a-1"],
  );

  await ctrl.refreshBackground();
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-9", "a-8"],
    "the item published here is not proof the fresh page joins the old history",
  );
  assert.equal(state.hasMore, true, "the skipped announcements stay reachable");
  await ctrl.loadMore(false);
  assert.deepEqual(olderCalls, ["a-3", "a-8"]);
  ctrl.dispose();
});

test("an older page asked for during a user refresh is dropped when the fresh first page lands", async () => {
  const at = (n) => `2026-12-15T0${n}:00:00Z`;
  const ann = (n) =>
    makeAnnouncement({ id: `a-${n}`, title: `Tin ${n}`, created_at: at(n) });
  const pendingFirst = [];
  const pendingOlder = [];
  let firstCalls = 0;
  const olderCursors = [];
  const client = {
    async list(options) {
      if (options.before) {
        olderCursors.push(options.before.id);
        return new Promise((resolve) => pendingOlder.push(resolve));
      }
      firstCalls += 1;
      if (firstCalls === 1) {
        return {
          items: [ann(6), ann(5)],
          has_more: true,
          next_before: { at: at(5), id: "a-5" },
        };
      }
      return new Promise((resolve) => pendingFirst.push(resolve));
    },
  };
  let state = null;
  const ctrl = createAnnouncementsController({
    client,
    onStateChange: (s) => {
      state = s;
    },
  });
  ctrl.syncContext({
    authority: "auth-user-refresh",
    accessState: "ready",
    canRead: true,
    canManage: false,
    blocked: false,
    unreadAnnouncementsCount: 0,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-6", "a-5"],
  );

  // "Tải lại", then "Xem thông báo cũ hơn" while the refresh still loads.
  ctrl.refresh();
  assert.equal(state.refreshing, true);
  const stale = ctrl.loadMore(false);
  assert.equal(state.loadingMore, true);
  assert.deepEqual(olderCursors, ["a-5"]);

  // A new announcement moved the first-page boundary from a-5 to a-6.
  pendingFirst.shift()({
    items: [ann(7), ann(6)],
    has_more: true,
    next_before: { at: at(6), id: "a-6" },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-7", "a-6"],
  );
  assert.equal(state.loadingMore, false, "the stale older page is dropped");
  assert.equal(state.hasMore, true);

  // The older page read from the old cursor lands late and is ignored.
  pendingOlder.shift()({
    items: [ann(4), ann(3)],
    has_more: false,
    next_before: null,
  });
  await stale;
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-7", "a-6"],
  );
  assert.equal(state.hasMore, true, "the list still offers older items");
  assert.equal(state.loadingMore, false);

  // "Xem thêm" now reads on from the fresh cursor, so a-5 is not lost.
  const next = ctrl.loadMore(false);
  assert.deepEqual(olderCursors, ["a-5", "a-6"]);
  pendingOlder.shift()({
    items: [ann(5), ann(4), ann(3)],
    has_more: false,
    next_before: null,
  });
  await next;
  assert.deepEqual(
    state.items.map((x) => x.id),
    ["a-7", "a-6", "a-5", "a-4", "a-3"],
  );
  assert.equal(state.hasMore, false);
  ctrl.dispose();
});

test("N6: AnnouncementsWorkspaceView folds Đăng thông báo mới when empty and opens for draft, error or publish result", async () => {
  const { AnnouncementsWorkspaceView: MountedAnnouncementsView } =
    loadTsxModule("apps/desktop/src/announcements/view.tsx");
  const baseProps = {
    accessState: "ready",
    canManage: true,
    includeArchived: false,
    blocked: false,
    listState: "ready",
    listError: "",
    items: [],
    hasMore: false,
    loadingMore: false,
    markingId: null,
    compose: { title: "", body: "", submitting: false, error: "" },
    publishStatus: undefined,
    publishStatusNonce: 0,
  };
  const view = mount(MountedAnnouncementsView, baseProps);
  try {
    const toggle = () =>
      view.find(
        (n) => n.type === "button" && n.text().includes("Đăng thông báo mới"),
      );
    assert.equal(toggle()?.props["aria-expanded"], false);
    assert.equal(
      view.find((n) => n.type === "textarea"),
      null,
    );

    // Clicking opens the fold and shows the empty-field hint and aria-describedby.
    toggle().props.onClick();
    await view.flush();
    assert.equal(toggle()?.props["aria-expanded"], true);
    assert.ok(view.find((n) => n.type === "textarea"));
    assert.ok(
      view.text().includes("Nhập tiêu đề và nội dung để đăng thông báo."),
    );
    const submitBtn = view.find(
      (n) => n.type === "button" && n.props.type === "submit",
    );
    assert.ok(submitBtn?.props["aria-describedby"]);

    // Closing works when empty.
    toggle().props.onClick();
    await view.flush();
    assert.equal(toggle()?.props["aria-expanded"], false);

    // An error auto-opens the fold so the error is visible.
    view.rerender({
      ...baseProps,
      compose: {
        title: "",
        body: "",
        submitting: false,
        error: "Chưa đăng được thông báo.",
      },
    });
    await view.flush();
    assert.equal(toggle()?.props["aria-expanded"], true);
    assert.ok(view.text().includes("Chưa đăng được thông báo."));

    // Closing and receiving a publishStatus auto-opens it, and publishStatus stays visible even if folded later.
    view.rerender(baseProps);
    await view.flush();
    toggle().props.onClick();
    await view.flush();
    assert.equal(toggle()?.props["aria-expanded"], false);

    view.rerender({
      ...baseProps,
      publishStatus: "Đã đăng thông báo.",
      publishStatusNonce: 1,
    });
    await view.flush();
    assert.equal(toggle()?.props["aria-expanded"], true);
    assert.ok(view.text().includes("Đã đăng thông báo."));

    toggle().props.onClick();
    await view.flush();
    assert.equal(toggle()?.props["aria-expanded"], false);
    assert.ok(view.text().includes("Đã đăng thông báo."));

    // Closing the fold while submitting a draft still re-opens it if publishing fails with an error.
    view.rerender(baseProps);
    await view.flush();
    view.rerender({
      ...baseProps,
      compose: {
        title: "Lịch nghỉ lễ",
        body: "Công ty nghỉ thứ Sáu.",
        submitting: true,
        error: "",
      },
    });
    await view.flush();
    assert.equal(toggle()?.props["aria-expanded"], true);

    toggle().props.onClick();
    await view.flush();
    assert.equal(toggle()?.props["aria-expanded"], false);

    view.rerender({
      ...baseProps,
      compose: {
        title: "Lịch nghỉ lễ",
        body: "Công ty nghỉ thứ Sáu.",
        submitting: false,
        error: "Chưa đăng được thông báo, thử lại.",
      },
    });
    await view.flush();
    assert.equal(toggle()?.props["aria-expanded"], true);
    assert.ok(view.text().includes("Chưa đăng được thông báo, thử lại."));
    assert.equal(
      view.find((n) => n.type === "input")?.props.value,
      "Lịch nghỉ lễ",
    );
    assert.equal(
      view.find((n) => n.type === "textarea")?.props.value,
      "Công ty nghỉ thứ Sáu.",
    );
  } finally {
    view.unmount();
  }
});

test("khung-9: createAnnouncementsController markRead focuses card on success, skips on 503 or item removed from list", async () => {
  const unread1 = makeAnnouncement({ id: "ann-mr-1", read_at: null });
  const unread2 = makeAnnouncement({ id: "ann-mr-2", read_at: null });
  let markReadMode = "503";
  let releaseMarkRead = null;
  let listItems = [unread1, unread2];
  let state = null;
  const focusedIds = [];

  const client = {
    async list() {
      return { items: listItems, has_more: false, next_before: null };
    },
    async create() {
      throw new Error("unexpected");
    },
    async markRead(id) {
      if (markReadMode === "503") {
        throw Object.assign(new Error("down"), { status: 503, code: null });
      }
      if (markReadMode === "defer") {
        return new Promise((resolve) => {
          releaseMarkRead = () => {
            const updated = makeAnnouncement({
              id,
              read_at: "2026-12-16T04:00:00Z",
            });
            resolve(updated);
          };
        });
      }
      return makeAnnouncement({
        id,
        read_at: "2026-12-16T03:00:00Z",
      });
    },
    async listReceipts() {
      return { items: [] };
    },
    async archive() {
      throw new Error("unexpected");
    },
    async remove() {
      throw new Error("unexpected");
    },
  };

  const ctrl = createAnnouncementsController({
    client,
    onStateChange: (s) => {
      state = s;
    },
    onFocusAnnouncement: (id) => {
      focusedIds.push(id);
    },
  });

  try {
    ctrl.syncContext({
      authority: "auth-focus",
      accessState: "ready",
      canRead: true,
      canManage: true,
      blocked: false,
      unreadAnnouncementsCount: 2,
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(state.items.length, 2);

    // 503 error must NOT trigger onFocusAnnouncement.
    await ctrl.markRead(unread1);
    assert.deepEqual(focusedIds, []);

    // Successful markRead with non-null read_at focuses the updated announcement card.
    markReadMode = "ok";
    await ctrl.markRead(unread1);
    assert.deepEqual(focusedIds, [unread1.id]);

    // If list switched (item no longer in current list) before markRead resolves, do NOT focus it.
    markReadMode = "defer";
    const pendingRead = ctrl.markRead(unread2);
    listItems = [];
    ctrl.setIncludeArchived(true);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(state.items.length, 0);
    releaseMarkRead();
    await pendingRead;
    assert.deepEqual(focusedIds, [unread1.id]);
  } finally {
    ctrl.dispose();
  }
});
