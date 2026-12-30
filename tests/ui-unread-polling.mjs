import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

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
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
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
    if (specifier.startsWith("@cv/ui/lib/")) {
      const rel = specifier.slice("@cv/ui/lib/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/lib", rel),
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
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const target = resolveTsTarget(path.resolve(parentDir, specifier));
      if (target) return { url: target, shortCircuit: true };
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

const { SupportApiError } =
  await import("../apps/desktop/src/support/client.ts");
const {
  EMPTY_UNREAD,
  POLL_FAST_MS,
  POLL_GLOBAL_MS,
  canPollUnread,
  createUnreadPollingController,
  nextBackoffDelayMs,
  nextUnreadRejectionStep,
  pollIntervalMsForRoute,
  resolveUnreadPollerMode,
  resolveUnreadRejection,
} = await import("../apps/desktop/src/support/unread-poller.ts");
const { createShellAccessRetryController } =
  await import("../apps/desktop/src/support/shell-access-retry.ts");
const { StaffFrame, formatUnreadBadge } =
  await import("@cv/ui/reference/StaffFrame");
const { AppShell, UIProvider } = await import("@cv/ui");
const { buildNavGroups } = await import("../apps/desktop/src/nav-groups.ts");

function createFakeClock() {
  let time = 1_000_000;
  let nextId = 1;
  const scheduled = [];
  return {
    now: () => time,
    setTimer(fn, ms) {
      const entry = { id: nextId++, fn, ms, at: time + ms, cancelled: false };
      scheduled.push(entry);
      return entry;
    },
    clearTimer(handle) {
      if (handle) handle.cancelled = true;
    },
    activeTimers: () => scheduled.filter((t) => !t.cancelled),
    advanceBy(ms) {
      time += ms;
      const ready = scheduled.filter((t) => !t.cancelled && t.at <= time);
      for (const t of ready) {
        t.cancelled = true;
        t.fn();
      }
    },
  };
}

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

test("canPollUnread, route interval and backoff sequence match backend contract", () => {
  assert.equal(pollIntervalMsForRoute("support"), POLL_FAST_MS);
  assert.equal(pollIntervalMsForRoute("overview"), POLL_GLOBAL_MS);
  assert.equal(pollIntervalMsForRoute("announcements"), POLL_GLOBAL_MS);

  assert.equal(canPollUnread(null, false), false);
  assert.equal(canPollUnread(["support.read"], false), false);
  assert.equal(canPollUnread(["announcement.read"], false), false);
  assert.equal(
    canPollUnread(["support.read", "announcement.read"], true),
    false,
  );
  assert.equal(
    canPollUnread(["support.read", "announcement.read"], false),
    true,
  );
  assert.equal(
    canPollUnread(["support.manage", "announcement.read"], false),
    true,
  );

  assert.equal(nextBackoffDelayMs(1), 5_000);
  assert.equal(nextBackoffDelayMs(2), 30_000);
  assert.equal(nextBackoffDelayMs(3), 60_000);
  assert.equal(nextBackoffDelayMs(7), 60_000);
});

test("controller polls at 30s/5s, prevents overlapping requests, pauses when hidden, backs off on 503 and recovers", async () => {
  const clock = createFakeClock();
  let visibility = "visible";
  const pendingResolvers = [];
  let latestUnread = EMPTY_UNREAD;
  let supportTicks = 0;

  const ctrl = createUnreadPollingController({
    initialRoute: "overview",
    getVisibility: () => visibility,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onUnread: (v) => {
      latestUnread = v;
    },
    onSupportTick: () => {
      supportTicks += 1;
    },
    fetchUnread: (signal) =>
      new Promise((resolve, reject) => {
        pendingResolvers.push({ resolve, reject, signal });
      }),
  });

  ctrl.start();
  assert.equal(pendingResolvers.length, 1);

  // Calling refreshNow while first request is still in-flight must NOT start an overlapping request.
  ctrl.refreshNow();
  assert.equal(pendingResolvers.length, 1);

  // Resolve first call -> triggers queued rerun once, then settles to 30_000ms timer.
  pendingResolvers[0].resolve({ messages: 2, announcements: 1, total: 3 });
  await flushMicrotasks();
  assert.equal(pendingResolvers.length, 2);
  pendingResolvers[1].resolve({ messages: 2, announcements: 1, total: 3 });
  await flushMicrotasks();

  assert.deepEqual(latestUnread, { messages: 2, announcements: 1, total: 3 });
  assert.equal(supportTicks, 0);
  assert.deepEqual(
    clock.activeTimers().map((t) => t.ms),
    [30_000],
  );

  // Moving to hidden cancels pending timer; switching to support while hidden waits.
  visibility = "hidden";
  ctrl.setVisibility("hidden");
  assert.equal(clock.activeTimers().length, 0);

  // Switching back to visible on support after >= 5s triggers immediate poll & notifies onSupportTick.
  clock.advanceBy(6_000);
  ctrl.setRoute("support");
  visibility = "visible";
  ctrl.setVisibility("visible");
  assert.equal(pendingResolvers.length, 3);
  pendingResolvers[2].resolve({ messages: 3, announcements: 1, total: 4 });
  await flushMicrotasks();
  assert.equal(supportTicks, 1);
  assert.deepEqual(
    clock.activeTimers().map((t) => t.ms),
    [5_000],
  );

  // Three consecutive 503 failures trigger 5s -> 30s -> 60s backoff without stopping permanently.
  for (const expectedDelay of [5_000, 30_000, 60_000]) {
    clock.advanceBy(clock.activeTimers()[0].ms);
    const req = pendingResolvers[pendingResolvers.length - 1];
    req.reject(new SupportApiError(503, "SERVICE_UNAVAILABLE"));
    await flushMicrotasks();
    assert.deepEqual(
      clock.activeTimers().map((t) => t.ms),
      [expectedDelay],
    );
  }

  // Healthy 200 immediately resets cadence back to normal 5_000ms on support.
  clock.advanceBy(60_000);
  pendingResolvers[pendingResolvers.length - 1].resolve({
    messages: 0,
    announcements: 0,
    total: 0,
  });
  await flushMicrotasks();
  assert.deepEqual(
    clock.activeTimers().map((t) => t.ms),
    [5_000],
  );
  ctrl.stop();
});

test("stop() and 401/403 abort in-flight fetch, ignore late responses, and clear badges", async () => {
  const clock = createFakeClock();
  const pendingResolvers = [];
  let latestUnread = { messages: 5, announcements: 2, total: 7 };
  let rejectedStatus = null;

  const ctrl = createUnreadPollingController({
    initialRoute: "overview",
    getVisibility: () => "visible",
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onUnread: (v) => {
      latestUnread = v;
    },
    onAccessRejected: (status) => {
      rejectedStatus = status;
    },
    fetchUnread: (signal) =>
      new Promise((resolve, reject) => {
        pendingResolvers.push({ resolve, reject, signal });
      }),
  });

  ctrl.start();
  assert.equal(pendingResolvers[0].signal.aborted, false);
  ctrl.stop();
  assert.equal(pendingResolvers[0].signal.aborted, true);
  assert.deepEqual(latestUnread, EMPTY_UNREAD);

  // Even if late promise resolves after stop(), unread stays empty.
  pendingResolvers[0].resolve({ messages: 99, announcements: 99, total: 198 });
  await flushMicrotasks();
  assert.deepEqual(latestUnread, EMPTY_UNREAD);

  // 403 returning false stops polling permanently and resets counts.
  ctrl.start();
  pendingResolvers[1].reject(new SupportApiError(403, "FORBIDDEN"));
  await flushMicrotasks();
  assert.equal(rejectedStatus, 403);
  assert.deepEqual(latestUnread, EMPTY_UNREAD);
  assert.equal(clock.activeTimers().length, 0);

  // 401 stops immediately, resets counts, and reports status 401 (#34).
  rejectedStatus = null;
  latestUnread = { messages: 2, announcements: 1, total: 3 };
  ctrl.start();
  pendingResolvers[2].reject(new SupportApiError(401, "UNAUTHORIZED"));
  await flushMicrotasks();
  assert.equal(rejectedStatus, 401);
  assert.deepEqual(latestUnread, EMPTY_UNREAD);
  assert.equal(clock.activeTimers().length, 0);
});

test("leaving support reschedules 30s minus elapsed (#10) and 403 hidden during recheck still stops/backs off (#6)", async () => {
  const clock = createFakeClock();
  const pendingResolvers = [];
  let visibility = "visible";
  let latestUnread = EMPTY_UNREAD;
  let onReject = () => false;

  const ctrl = createUnreadPollingController({
    initialRoute: "support",
    getVisibility: () => visibility,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onUnread: (v) => {
      latestUnread = v;
    },
    onAccessRejected: (s) => onReject(s),
    fetchUnread: (signal) =>
      new Promise((resolve, reject) => {
        pendingResolvers.push({ resolve, reject, signal });
      }),
  });

  // Leaving support mid-5s-interval reschedules remaining 30s - elapsed (#10).
  ctrl.start();
  pendingResolvers[0].resolve({ messages: 1, announcements: 1, total: 2 });
  await flushMicrotasks();
  assert.equal(clock.activeTimers()[0]?.ms, POLL_FAST_MS);
  clock.advanceBy(1_500);
  ctrl.setRoute("overview");
  assert.equal(clock.activeTimers().length, 1);
  assert.equal(clock.activeTimers()[0]?.ms, POLL_GLOBAL_MS - 1_500);

  // 403 rejection while tab turns hidden during async recheck returning false must still stop (#6).
  let resolveRecheck;
  onReject = () =>
    new Promise((resolve) => {
      resolveRecheck = resolve;
    });
  clock.advanceBy(POLL_GLOBAL_MS - 1_500);
  assert.equal(pendingResolvers.length, 2);
  pendingResolvers[1].reject(new SupportApiError(403, "FORBIDDEN"));
  await flushMicrotasks();
  visibility = "hidden";
  ctrl.setVisibility("hidden");
  resolveRecheck(false);
  await flushMicrotasks();
  assert.deepEqual(latestUnread, EMPTY_UNREAD);
  visibility = "visible";
  ctrl.setVisibility("visible");
  ctrl.refreshNow();
  assert.equal(pendingResolvers.length, 2);

  // Same hidden timing with verified true keeps 60s backoff upon becoming visible (#6).
  onReject = () =>
    new Promise((resolve) => {
      resolveRecheck = resolve;
    });
  ctrl.start();
  pendingResolvers[2].reject(new SupportApiError(403, "FORBIDDEN"));
  await flushMicrotasks();
  visibility = "hidden";
  ctrl.setVisibility("hidden");
  resolveRecheck(true);
  await flushMicrotasks();
  visibility = "visible";
  ctrl.setVisibility("visible");
  assert.equal(clock.activeTimers()[0]?.ms, 60_000);
  ctrl.stop();
});

test("resolveUnreadPollerMode (#34) and createShellAccessRetryController (#8, #27) match lifecycle and backoff rules", async () => {
  assert.equal(
    resolveUnreadPollerMode({
      hasSession: false,
      hasAuthority: true,
      hasPermissions: true,
      blocked: false,
    }),
    "stopped",
  );
  assert.equal(
    resolveUnreadPollerMode({
      hasSession: true,
      hasAuthority: false,
      hasPermissions: true,
      blocked: false,
    }),
    "stopped",
  );
  assert.equal(
    resolveUnreadPollerMode({
      hasSession: true,
      hasAuthority: true,
      hasPermissions: false,
      blocked: false,
    }),
    "stopped",
  );
  assert.equal(
    resolveUnreadPollerMode({
      hasSession: true,
      hasAuthority: true,
      hasPermissions: true,
      blocked: true,
    }),
    "paused",
  );
  assert.equal(
    resolveUnreadPollerMode({
      hasSession: true,
      hasAuthority: true,
      hasPermissions: true,
      blocked: false,
    }),
    "active",
  );

  // StrictMode remount must still schedule 5s first, then 30s, then 60s (#8).
  const clock = createFakeClock();
  const retrySignals = [];
  const firstMount = createShellAccessRetryController({
    retry: (signal) => {
      retrySignals.push(signal);
      return Promise.resolve(false);
    },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  firstMount.sync({
    authorityKey: "a1",
    blocked: false,
    accessState: "error",
    hasValue: false,
  });
  firstMount.dispose();
  assert.equal(clock.activeTimers().length, 0);

  const secondMount = createShellAccessRetryController({
    retry: (signal) => {
      retrySignals.push(signal);
      return Promise.resolve(false);
    },
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  secondMount.sync({
    authorityKey: "a1",
    blocked: false,
    accessState: "error",
    hasValue: false,
  });
  assert.equal(clock.activeTimers()[0]?.ms, POLL_FAST_MS);
  clock.advanceBy(POLL_FAST_MS);
  await flushMicrotasks();
  assert.equal(retrySignals.length, 1);
  assert.equal(clock.activeTimers()[0]?.ms, POLL_GLOBAL_MS);
  clock.advanceBy(POLL_GLOBAL_MS);
  await flushMicrotasks();
  assert.equal(retrySignals.length, 2);
  assert.equal(clock.activeTimers()[0]?.ms, 60_000);

  // Blocked -> unblocked triggers immediate retry & resets backoff counter (#27).
  secondMount.sync({
    authorityKey: "a1",
    blocked: true,
    accessState: "error",
    hasValue: false,
  });
  assert.equal(clock.activeTimers().length, 0);
  secondMount.sync({
    authorityKey: "a1",
    blocked: false,
    accessState: "error",
    hasValue: false,
  });
  assert.equal(retrySignals.length, 3);
  await flushMicrotasks();
  assert.equal(clock.activeTimers()[0]?.ms, POLL_FAST_MS);

  // Ready access clears all timers.
  secondMount.sync({
    authorityKey: "a1",
    blocked: false,
    accessState: "ready",
    hasValue: true,
  });
  assert.equal(clock.activeTimers().length, 0);
  secondMount.dispose();
});

test("403 with verified session schedules 60s backoff retry, and setPaused preserves unread counts during outage", async () => {
  const clock = createFakeClock();
  const pendingResolvers = [];
  let latestUnread = EMPTY_UNREAD;
  let visibility = "visible";

  const ctrl = createUnreadPollingController({
    initialRoute: "support",
    getVisibility: () => visibility,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onUnread: (v) => {
      latestUnread = v;
    },
    onAccessRejected: () => true,
    fetchUnread: (signal) =>
      new Promise((resolve, reject) => {
        pendingResolvers.push({ resolve, reject, signal });
      }),
  });

  ctrl.start();
  pendingResolvers[0].resolve({ messages: 4, announcements: 2, total: 6 });
  await flushMicrotasks();
  assert.deepEqual(latestUnread, { messages: 4, announcements: 2, total: 6 });

  // Pausing during transient outage aborts any next fetch without zeroing badges.
  ctrl.setPaused(true);
  assert.deepEqual(latestUnread, { messages: 4, announcements: 2, total: 6 });
  assert.equal(clock.activeTimers().length, 0);

  // Resuming triggers cycle cleanly.
  ctrl.setPaused(false);
  assert.equal(pendingResolvers.length, 2);

  // Leaving support switches interval to 30s and returning from hidden before 30s waits remaining time.
  ctrl.setRoute("overview");
  pendingResolvers[1].resolve({ messages: 4, announcements: 2, total: 6 });
  await flushMicrotasks();
  const overviewTimer = clock.activeTimers()[0];
  assert.equal(overviewTimer.ms, POLL_GLOBAL_MS);
  visibility = "hidden";
  ctrl.setVisibility("hidden");
  assert.equal(clock.activeTimers().length, 0);
  clock.advanceBy(10_000);
  visibility = "visible";
  ctrl.setVisibility("visible");
  assert.equal(pendingResolvers.length, 2);
  assert.equal(clock.activeTimers()[0]?.ms, POLL_GLOBAL_MS - 10_000);

  // Advance 20s to run fetch, then reject with 403 -> schedules 60s backoff because onAccessRejected returns true.
  clock.advanceBy(POLL_GLOBAL_MS - 10_000);
  assert.equal(pendingResolvers.length, 3);
  pendingResolvers[2].reject(new SupportApiError(403, "FORBIDDEN"));
  await flushMicrotasks();
  await flushMicrotasks();
  assert.equal(clock.activeTimers()[0]?.ms, 60_000);
  ctrl.stop();
});

test("403 keeps backoff when recheck returns backoff (#rechecking/outage) and recovers from stop via setPaused(false) (Round 2 Old #27 / New #16)", async () => {
  const clock = createFakeClock();
  const pendingResolvers = [];
  let latestUnread = EMPTY_UNREAD;
  let rejectDecision = "backoff";

  const ctrl = createUnreadPollingController({
    initialRoute: "overview",
    getVisibility: () => "visible",
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onUnread: (v) => {
      latestUnread = v;
    },
    onAccessRejected: () => rejectDecision,
    fetchUnread: (signal) =>
      new Promise((resolve, reject) => {
        pendingResolvers.push({ resolve, reject, signal });
      }),
  });

  ctrl.start();
  pendingResolvers[0].resolve({ messages: 3, announcements: 1, total: 4 });
  await flushMicrotasks();
  assert.deepEqual(latestUnread, { messages: 3, announcements: 1, total: 4 });

  // Returning "backoff" keeps polling on 60s timer without zeroing badges.
  clock.advanceBy(POLL_GLOBAL_MS);
  assert.equal(pendingResolvers.length, 2);
  pendingResolvers[1].reject(new SupportApiError(403, "FORBIDDEN"));
  await flushMicrotasks();
  assert.deepEqual(latestUnread, { messages: 3, announcements: 1, total: 4 });
  assert.equal(clock.activeTimers()[0]?.ms, 60_000);

  // If 403 stopped polling ("stop"), refreshNow() respects stop while unpausing (setPaused(false)) recovers once.
  rejectDecision = "stop";
  clock.advanceBy(60_000);
  assert.equal(pendingResolvers.length, 3);
  pendingResolvers[2].reject(new SupportApiError(403, "FORBIDDEN"));
  await flushMicrotasks();
  assert.deepEqual(latestUnread, EMPTY_UNREAD);
  assert.equal(clock.activeTimers().length, 0);

  ctrl.refreshNow();
  assert.equal(pendingResolvers.length, 3);

  ctrl.setPaused(true);
  ctrl.setPaused(false);
  assert.equal(pendingResolvers.length, 4);
  pendingResolvers[3].resolve({ messages: 2, announcements: 1, total: 3 });
  await flushMicrotasks();
  assert.deepEqual(latestUnread, { messages: 2, announcements: 1, total: 3 });
  ctrl.stop();
});

test("StaffFrame SSR renders permissions-filtered nav and unread badges with 99+ cap", () => {
  assert.equal(formatUnreadBadge(0), null);
  assert.equal(formatUnreadBadge(4), "4");
  assert.equal(formatUnreadBadge(120), "99+");

  const noPermsHtml = renderToStaticMarkup(
    React.createElement(
      UIProvider,
      { appearance: "reference" },
      React.createElement(StaffFrame, {
        route: "overview",
        navigate: () => {},
        account: "staff",
        role: "Nhân viên tuyển dụng",
        connection: "OK",
        notice: null,
        logout: () => {},
        permissions: ["company.read"],
        unreadBadges: { support: 3, announcements: 2 },
      }),
    ),
  );
  assert.doesNotMatch(noPermsHtml, /Tin nhắn/u);
  assert.doesNotMatch(noPermsHtml, /Thông báo chung/u);
  assert.doesNotMatch(noPermsHtml, /nav-unread-badge/u);

  const undefinedPermsHtml = renderToStaticMarkup(
    React.createElement(
      UIProvider,
      { appearance: "reference" },
      React.createElement(StaffFrame, {
        route: "overview",
        navigate: () => {},
        account: "staff",
        role: "Nhân viên tuyển dụng",
        connection: "OK",
        notice: null,
        logout: () => {},
        permissions: undefined,
      }),
    ),
  );
  assert.doesNotMatch(undefinedPermsHtml, /Tin nhắn/u);

  const withBadgesHtml = renderToStaticMarkup(
    React.createElement(
      UIProvider,
      { appearance: "reference" },
      React.createElement(StaffFrame, {
        route: "support",
        navigate: () => {},
        account: "staff",
        role: "Nhân viên tuyển dụng",
        connection: "OK",
        notice: null,
        logout: () => {},
        permissions: ["support.read", "announcement.read"],
        unreadBadges: { support: 4, announcements: 120 },
      }),
    ),
  );
  assert.match(withBadgesHtml, /Tin nhắn/u);
  assert.match(withBadgesHtml, /Thông báo chung/u);
  assert.match(
    withBadgesHtml,
    /<span class="nav-unread-badge" aria-hidden="true">4<\/span>/u,
  );
  assert.match(
    withBadgesHtml,
    /<span class="nav-unread-badge" aria-hidden="true">99\+<\/span>/u,
  );
  assert.match(withBadgesHtml, /<span class="sr-only">, 4 chưa đọc<\/span>/u);
  assert.match(withBadgesHtml, /<span class="sr-only">, 120 chưa đọc<\/span>/u);
});

test("AppShell SSR renders permission-filtered navGroups and separate support/announcements unread badges with 99+ cap", () => {
  const shellProps = {
    route: "overview",
    sidebarPinned: true,
    onToggleSidebarPin: () => {},
    theme: "light",
    onToggleTheme: () => {},
    onNavigate: () => {},
    onLogout: () => {},
    account: "staff",
    role: "Nhân viên tuyển dụng",
    connection: "OK",
    notice: null,
  };

  const noPermsHtml = renderToStaticMarkup(
    React.createElement(
      UIProvider,
      { appearance: "reference" },
      React.createElement(
        AppShell,
        {
          ...shellProps,
          navGroups: buildNavGroups(["company.read"], {
            unassessedCount: 0,
            unreadSupportMessages: 3,
            unreadAnnouncements: 2,
          }),
        },
        React.createElement("div", null, "content"),
      ),
    ),
  );
  assert.doesNotMatch(noPermsHtml, /Tin nhắn/u);
  assert.doesNotMatch(noPermsHtml, /Thông báo chung/u);
  assert.match(noPermsHtml, /Khác/u);
  assert.doesNotMatch(noPermsHtml, /data-slot="sidebar-nav-badge"/u);

  const undefinedPermsHtml = renderToStaticMarkup(
    React.createElement(
      UIProvider,
      { appearance: "reference" },
      React.createElement(
        AppShell,
        {
          ...shellProps,
          navGroups: buildNavGroups(undefined, {
            unassessedCount: 0,
            unreadSupportMessages: 5,
            unreadAnnouncements: 5,
          }),
        },
        React.createElement("div", null, "content"),
      ),
    ),
  );
  assert.doesNotMatch(undefinedPermsHtml, /Tin nhắn/u);
  assert.doesNotMatch(undefinedPermsHtml, /Thông báo chung/u);
  assert.match(undefinedPermsHtml, /Khác/u);

  const withBadgesHtml = renderToStaticMarkup(
    React.createElement(
      UIProvider,
      { appearance: "reference" },
      React.createElement(
        AppShell,
        {
          ...shellProps,
          route: "support",
          navGroups: buildNavGroups(["support.read", "announcement.read"], {
            unassessedCount: 7,
            unreadSupportMessages: 4,
            unreadAnnouncements: 120,
          }),
        },
        React.createElement("div", null, "content"),
      ),
    ),
  );
  assert.match(withBadgesHtml, /Khác/u);
  assert.match(withBadgesHtml, /Tin nhắn/u);
  assert.match(withBadgesHtml, /Thông báo chung/u);
  assert.match(withBadgesHtml, /Vị trí tuyển dụng/u);
  assert.match(withBadgesHtml, /Chấm điểm/u);
  assert.match(withBadgesHtml, /So sánh/u);
  assert.match(withBadgesHtml, /Báo cáo/u);
  assert.match(withBadgesHtml, />4<\/span>/u);
  assert.match(withBadgesHtml, />99\+<\/span>/u);
  assert.match(withBadgesHtml, />7<\/span>/u);
  assert.match(withBadgesHtml, /<span class="sr-only">, 4 chưa đọc<\/span>/u);
  assert.match(withBadgesHtml, /<span class="sr-only">, 120 chưa đọc<\/span>/u);
  assert.match(
    withBadgesHtml,
    /<span class="sr-only">, 7 hồ sơ chưa chấm<\/span>/u,
  );
});

test("a rejected unread poll rechecks the session, then the access, and stops or backs off", () => {
  const identity = { login_name: "nv.1" };
  const full = ["support.read", "announcement.read"];

  // Not a 403: the access layer rechecks and the poller stops.
  assert.equal(
    nextUnreadRejectionStep({ status: 401, identity }),
    "recheck_access",
  );

  // A 403 always rechecks the session first.
  assert.equal(
    nextUnreadRejectionStep({ status: 403, identity }),
    "recheck_session",
  );
  assert.equal(
    nextUnreadRejectionStep({ status: 403, identity: undefined }),
    "recheck_session",
  );

  // The recheck ended the session: stop, whatever the recheck answered.
  assert.equal(
    nextUnreadRejectionStep({
      status: 403,
      identity: undefined,
      sessionValid: true,
    }),
    "stop",
  );
  assert.equal(
    nextUnreadRejectionStep({
      status: 403,
      identity: undefined,
      sessionValid: false,
    }),
    "stop",
  );
  // The session is still held but could not be confirmed (an outage): back off.
  assert.equal(
    nextUnreadRejectionStep({ status: 403, identity, sessionValid: false }),
    "backoff",
  );
  // A confirmed session: read the access again.
  assert.equal(
    nextUnreadRejectionStep({ status: 403, identity, sessionValid: true }),
    "refresh_access",
  );

  // After the access refresh.
  assert.equal(
    nextUnreadRejectionStep({
      status: 403,
      identity,
      sessionValid: true,
      permissions: ["support.read"],
    }),
    "stop",
    "the unread permissions were taken away",
  );
  assert.equal(
    nextUnreadRejectionStep({
      status: 403,
      identity,
      sessionValid: true,
      permissions: full,
    }),
    "backoff",
  );
  assert.equal(
    nextUnreadRejectionStep({
      status: 403,
      identity,
      sessionValid: true,
      permissions: null,
    }),
    "backoff",
    "the access could not be read: try again later",
  );
  assert.equal(
    nextUnreadRejectionStep({
      status: 403,
      identity: undefined,
      sessionValid: true,
      permissions: full,
    }),
    "stop",
    "the session ended while the access was read",
  );
});

function fakeRejectionDeps({
  recheckSession = async () => true,
  refreshPermissions = async () => ["support.read", "announcement.read"],
} = {}) {
  const calls = [];
  const state = { identity: { login_name: "nv.1" } };
  const deps = {
    identity: () => state.identity,
    recheckSession: async () => {
      calls.push("recheckSession");
      return recheckSession(state);
    },
    refreshPermissions: async () => {
      calls.push("refreshPermissions");
      return refreshPermissions(state);
    },
    recheckAccess: () => {
      calls.push("recheckAccess");
    },
  };
  return { calls, state, deps };
}

test("a session that ends while it is rechecked stops the poller", async () => {
  for (const answer of [true, false]) {
    const { calls, deps } = fakeRejectionDeps({
      recheckSession: async (state) => {
        state.identity = undefined;
        return answer;
      },
    });
    assert.equal(await resolveUnreadRejection(403, deps), "stop");
    assert.deepEqual(calls, ["recheckSession"]);
  }
});

test("a session that ends while the access is read stops the poller", async () => {
  const { calls, deps } = fakeRejectionDeps({
    refreshPermissions: async (state) => {
      state.identity = undefined;
      return ["support.read", "announcement.read"];
    },
  });
  assert.equal(await resolveUnreadRejection(403, deps), "stop");
  assert.deepEqual(calls, ["recheckSession", "refreshPermissions"]);
});

test("a rejection that is not a 403 goes to the access layer and stops", async () => {
  const { calls, deps } = fakeRejectionDeps();
  assert.equal(await resolveUnreadRejection(401, deps), "stop");
  assert.deepEqual(calls, ["recheckAccess"]);
});

test("unread permissions taken away stop the poller", async () => {
  const { calls, deps } = fakeRejectionDeps({
    refreshPermissions: async () => ["support.read"],
  });
  assert.equal(await resolveUnreadRejection(403, deps), "stop");
  assert.deepEqual(calls, ["recheckSession", "refreshPermissions"]);
});

test("an access read that fails backs off, and so does a full access", async () => {
  for (const refreshPermissions of [
    async () => null,
    async () => {
      throw new Error("network");
    },
    async () => ["support.read", "announcement.read"],
  ]) {
    const { calls, deps } = fakeRejectionDeps({ refreshPermissions });
    assert.equal(await resolveUnreadRejection(403, deps), "backoff");
    assert.deepEqual(calls, ["recheckSession", "refreshPermissions"]);
  }
});

test("a session recheck that cannot confirm the session backs off", async () => {
  for (const recheckSession of [
    async () => false,
    async () => {
      throw new Error("network");
    },
  ]) {
    const { calls, deps } = fakeRejectionDeps({ recheckSession });
    assert.equal(await resolveUnreadRejection(403, deps), "backoff");
    assert.deepEqual(calls, ["recheckSession"]);
  }
});
