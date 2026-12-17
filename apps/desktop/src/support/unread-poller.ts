import { useCallback, useEffect, useRef, useState } from "react";
import type { MemorySessionState } from "@cv/api-client/session";
import type { StaffRoute } from "@cv/ui/reference/StaffFrame";
import { SupportApiError, callStaffApi } from "./client";
import type { SupportUnread } from "./model";

export const POLL_FAST_MS = 5_000;
export const POLL_GLOBAL_MS = 30_000;
export const EMPTY_UNREAD: SupportUnread = {
  messages: 0,
  announcements: 0,
  total: 0,
};

export function pollIntervalMsForRoute(route: StaffRoute): number {
  return route === "support" ? POLL_FAST_MS : POLL_GLOBAL_MS;
}

export function hasUnreadPermissions(
  permissions: readonly string[] | null | undefined,
): boolean {
  if (!permissions) return false;
  const hasChat =
    permissions.includes("support.read") ||
    permissions.includes("support.manage");
  return hasChat && permissions.includes("announcement.read");
}

export function canPollUnread(
  permissions: readonly string[] | null | undefined,
  blocked: boolean,
): boolean {
  if (blocked) return false;
  return hasUnreadPermissions(permissions);
}

/** 5s -> 30s -> 60s exponential backoff cap for transient 503/network outages. */
export function nextBackoffDelayMs(consecutiveFailures: number): number {
  if (consecutiveFailures <= 1) return 5_000;
  if (consecutiveFailures === 2) return 30_000;
  return 60_000;
}

export function readSupportUnread(
  session: MemorySessionState,
  signal: AbortSignal,
): Promise<SupportUnread> {
  return callStaffApi(session, signal, (c) =>
    c.GET("/staff/v1/support/unread", { signal }),
  );
}

type TimerHandle = ReturnType<typeof globalThis.setTimeout>;

export type AccessRejectionResult = "stop" | "backoff";

/** What the shell learns next about a rejected unread poll, or how it ends. */
export type UnreadRejectionStep =
  | AccessRejectionResult
  | "recheck_access"
  | "recheck_session"
  | "refresh_access";

/**
 * A 403 first rechecks the session, then reads the access again; any other
 * status goes to the access layer and stops the poller. `identity` is the
 * session's identity now (`access.session?.identity()`), undefined once the
 * session ended. `sessionValid` is undefined until the session was rechecked;
 * `permissions` is undefined until the access was read again, null when that
 * read failed.
 */
export function nextUnreadRejectionStep(args: {
  status: number;
  identity: unknown;
  sessionValid?: boolean;
  permissions?: readonly string[] | null;
}): UnreadRejectionStep {
  if (args.status !== 403) return "recheck_access";
  if (args.sessionValid === undefined) return "recheck_session";
  if (!args.identity) return "stop";
  if (!args.sessionValid) return "backoff";
  if (args.permissions === undefined) return "refresh_access";
  if (args.permissions && !hasUnreadPermissions(args.permissions)) {
    return "stop";
  }
  return "backoff";
}

export type UnreadRejectionDeps = Readonly<{
  /** The session's identity now; undefined once the session ended. */
  identity: () => unknown;
  /** Confirms the session with the server; false when it could not. */
  recheckSession: () => Promise<boolean>;
  /** Reads the access again; null when that read failed. */
  refreshPermissions: () => Promise<readonly string[] | null>;
  /** Hands a rejection that is not a 403 to the access layer. */
  recheckAccess: () => void;
}>;

/**
 * Walks `nextUnreadRejectionStep` until it says how the poller goes on. The
 * identity is read again before every step, so a session that ends while it is
 * rechecked or while the access is read stops the poller. A recheck or a read
 * that throws counts as one that could not be done.
 */
export async function resolveUnreadRejection(
  status: number,
  deps: UnreadRejectionDeps,
): Promise<AccessRejectionResult> {
  const facts: {
    sessionValid?: boolean;
    permissions?: readonly string[] | null;
  } = {};
  for (;;) {
    const step = nextUnreadRejectionStep({
      status,
      identity: deps.identity(),
      ...facts,
    });
    if (step === "recheck_access") {
      deps.recheckAccess();
      return "stop";
    }
    if (step === "recheck_session") {
      facts.sessionValid = await deps.recheckSession().catch(() => false);
    } else if (step === "refresh_access") {
      facts.permissions = await deps.refreshPermissions().catch(() => null);
    } else {
      return step;
    }
  }
}

export type UnreadPollingDeps = Readonly<{
  fetchUnread: (signal: AbortSignal) => Promise<SupportUnread>;
  initialRoute: StaffRoute;
  getVisibility: () => string;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => TimerHandle;
  clearTimer?: (handle: TimerHandle) => void;
  onUnread: (unread: SupportUnread) => void;
  onSupportTick?: ((unread: SupportUnread) => void) | undefined;
  onAccessRejected?:
    | ((
        status: number,
      ) =>
        | boolean
        | AccessRejectionResult
        | undefined
        | Promise<boolean | AccessRejectionResult | undefined>)
    | undefined;
}>;

export type UnreadPollingController = Readonly<{
  start: () => void;
  stop: () => void;
  setRoute: (route: StaffRoute) => void;
  setVisibility: (state: string) => void;
  setPaused: (paused: boolean) => void;
  refreshNow: () => void;
}>;

export function createUnreadPollingController(
  deps: UnreadPollingDeps,
): UnreadPollingController {
  const nowFn = deps.now ?? (() => Date.now());
  const setTimerFn =
    deps.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clearTimerFn =
    deps.clearTimer ??
    ((handle) => {
      globalThis.clearTimeout(handle);
    });

  const state: {
    route: StaffRoute;
    running: boolean;
    paused: boolean;
    stoppedByRejection: boolean;
    generation: number;
    timer: TimerHandle | null;
    inFlight: AbortController | null;
    rerunAfterInFlight: boolean;
    consecutiveFailures: number;
    lastAttemptAt: number | null;
  } = {
    route: deps.initialRoute,
    running: false,
    paused: false,
    stoppedByRejection: false,
    generation: 0,
    timer: null,
    inFlight: null,
    rerunAfterInFlight: false,
    consecutiveFailures: 0,
    lastAttemptAt: null,
  };

  const isStale = (gen: number, ctrl?: AbortController): boolean =>
    !state.running || gen !== state.generation || Boolean(ctrl?.signal.aborted);

  const isActiveVisible = (gen: number): boolean =>
    !isStale(gen) && !state.paused && deps.getVisibility() !== "hidden";

  const cancelTimer = () => {
    if (state.timer !== null) {
      clearTimerFn(state.timer);
      state.timer = null;
    }
  };

  const scheduleAfter = (delayMs: number, expectedGen: number) => {
    cancelTimer();
    if (!isActiveVisible(expectedGen)) return;
    state.timer = setTimerFn(
      () => {
        state.timer = null;
        if (isActiveVisible(expectedGen)) {
          void runCycle(expectedGen);
        }
      },
      Math.max(0, delayMs),
    );
  };

  const runCycle = async (expectedGen: number): Promise<void> => {
    if (!isActiveVisible(expectedGen)) return;
    if (state.inFlight !== null) {
      state.rerunAfterInFlight = true;
      return;
    }
    cancelTimer();
    const controller = new AbortController();
    state.inFlight = controller;
    state.lastAttemptAt = nowFn();
    let nextDelay = pollIntervalMsForRoute(state.route);
    try {
      const value = await deps.fetchUnread(controller.signal);
      if (isStale(expectedGen, controller) || state.paused) return;
      state.consecutiveFailures = 0;
      deps.onUnread(value);
      if (state.route === "support") deps.onSupportTick?.(value);
      nextDelay = pollIntervalMsForRoute(state.route);
    } catch (err) {
      if (isStale(expectedGen, controller) || state.paused) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (
        err instanceof SupportApiError &&
        (err.status === 401 || err.status === 403)
      ) {
        if (err.status === 401) {
          state.running = false;
          state.rerunAfterInFlight = false;
          deps.onUnread(EMPTY_UNREAD);
          void deps.onAccessRejected?.(err.status);
          return;
        }
        state.rerunAfterInFlight = false;
        const decision = await deps.onAccessRejected?.(403);
        if (isStale(expectedGen, controller)) return;
        if (decision === true || decision === "backoff") {
          state.consecutiveFailures = Math.max(state.consecutiveFailures, 3);
          nextDelay = nextBackoffDelayMs(state.consecutiveFailures);
        } else {
          state.stoppedByRejection = true;
          state.running = false;
          deps.onUnread(EMPTY_UNREAD);
          return;
        }
      } else {
        state.consecutiveFailures += 1;
        nextDelay = nextBackoffDelayMs(state.consecutiveFailures);
      }
    } finally {
      if (state.inFlight === controller) state.inFlight = null;
    }

    if (!isActiveVisible(expectedGen)) return;
    if (state.rerunAfterInFlight) {
      state.rerunAfterInFlight = false;
      void runCycle(expectedGen);
      return;
    }
    scheduleAfter(nextDelay, expectedGen);
  };

  return {
    start() {
      if (state.running) return;
      state.generation += 1;
      state.running = true;
      state.stoppedByRejection = false;
      state.consecutiveFailures = 0;
      if (!state.paused && deps.getVisibility() !== "hidden") {
        void runCycle(state.generation);
      }
    },
    stop() {
      state.running = false;
      state.stoppedByRejection = false;
      state.generation += 1;
      state.rerunAfterInFlight = false;
      cancelTimer();
      state.inFlight?.abort();
      state.inFlight = null;
      state.lastAttemptAt = null;
      deps.onUnread(EMPTY_UNREAD);
    },
    setRoute(nextRoute) {
      if (state.route === nextRoute) return;
      state.route = nextRoute;
      if (!state.running || state.paused || deps.getVisibility() === "hidden")
        return;
      if (nextRoute === "support" && state.consecutiveFailures === 0) {
        const elapsed =
          state.lastAttemptAt === null
            ? POLL_FAST_MS
            : nowFn() - state.lastAttemptAt;
        if (elapsed >= POLL_FAST_MS) {
          void runCycle(state.generation);
        } else {
          scheduleAfter(POLL_FAST_MS - elapsed, state.generation);
        }
      } else if (
        nextRoute !== "support" &&
        state.timer !== null &&
        state.consecutiveFailures === 0
      ) {
        const elapsed =
          state.lastAttemptAt === null
            ? 0
            : Math.max(0, nowFn() - state.lastAttemptAt);
        scheduleAfter(Math.max(0, POLL_GLOBAL_MS - elapsed), state.generation);
      }
    },
    setVisibility(visState) {
      if (!state.running) return;
      if (visState === "hidden") {
        cancelTimer();
        return;
      }
      if (state.paused || state.inFlight !== null) return;
      const interval =
        state.consecutiveFailures > 0
          ? nextBackoffDelayMs(state.consecutiveFailures)
          : pollIntervalMsForRoute(state.route);
      const elapsed =
        state.lastAttemptAt === null ? interval : nowFn() - state.lastAttemptAt;
      if (elapsed >= interval) {
        void runCycle(state.generation);
      } else {
        scheduleAfter(interval - elapsed, state.generation);
      }
    },
    setPaused(nextPaused) {
      if (state.paused === nextPaused) return;
      state.paused = nextPaused;
      if (nextPaused) {
        state.rerunAfterInFlight = false;
        cancelTimer();
        state.inFlight?.abort();
        state.inFlight = null;
        return;
      }
      if (deps.getVisibility() === "hidden") return;
      if (!state.running && state.stoppedByRejection) {
        state.stoppedByRejection = false;
        state.running = true;
        state.generation += 1;
        state.consecutiveFailures = Math.max(state.consecutiveFailures, 3);
        void runCycle(state.generation);
        return;
      }
      if (!state.running) return;
      void runCycle(state.generation);
    },
    refreshNow() {
      if (!state.running || state.paused || deps.getVisibility() === "hidden")
        return;
      void runCycle(state.generation);
    },
  };
}

export type UnreadPollerMode = "stopped" | "paused" | "active";

export function resolveUnreadPollerMode(args: {
  hasSession: boolean;
  hasAuthority: boolean;
  hasPermissions: boolean;
  blocked: boolean;
}): UnreadPollerMode {
  if (!args.hasSession || !args.hasAuthority || !args.hasPermissions) {
    return "stopped";
  }
  if (args.blocked) return "paused";
  return "active";
}

export function useSupportUnread({
  session,
  permissions,
  authorityKey,
  route,
  blocked,
  onAccessRejected,
}: {
  session: MemorySessionState | null;
  permissions: readonly string[] | null;
  authorityKey: string | null;
  route: StaffRoute;
  blocked: boolean;
  onAccessRejected: (
    status: number,
  ) =>
    boolean | AccessRejectionResult | Promise<boolean | AccessRejectionResult>;
}): Readonly<{
  unread: SupportUnread;
  livePollTick: number;
  refreshNow: () => void;
}> {
  const [unread, setUnread] = useState<SupportUnread>(EMPTY_UNREAD);
  const [livePollTick, setLivePollTick] = useState(0);
  const controllerRef = useRef<UnreadPollingController | null>(null);
  const routeRef = useRef(route);
  routeRef.current = route;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  const rejectedRef = useRef(onAccessRejected);
  rejectedRef.current = onAccessRejected;

  const hasPerms = hasUnreadPermissions(permissions);
  const mode = resolveUnreadPollerMode({
    hasSession: Boolean(session),
    hasAuthority: Boolean(authorityKey),
    hasPermissions: hasPerms,
    blocked,
  });
  const shouldRun = mode !== "stopped";

  useEffect(() => {
    if (!shouldRun || !session || !authorityKey) {
      controllerRef.current?.stop();
      controllerRef.current = null;
      setUnread(EMPTY_UNREAD);
      return;
    }
    const ctrl = createUnreadPollingController({
      fetchUnread: (signal) => readSupportUnread(session, signal),
      initialRoute: routeRef.current,
      getVisibility: () =>
        typeof document !== "undefined" ? document.visibilityState : "visible",
      onUnread: setUnread,
      onSupportTick: () => {
        setLivePollTick((n) => n + 1);
      },
      onAccessRejected: (status) => rejectedRef.current(status),
    });
    controllerRef.current = ctrl;
    ctrl.setPaused(blockedRef.current);
    ctrl.start();

    const onVisibility = () => {
      if (typeof document !== "undefined") {
        ctrl.setVisibility(document.visibilityState);
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    return () => {
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
      ctrl.stop();
      if (controllerRef.current === ctrl) controllerRef.current = null;
    };
  }, [shouldRun, session, authorityKey]);

  useEffect(() => {
    controllerRef.current?.setPaused(mode === "paused");
  }, [mode]);

  useEffect(() => {
    controllerRef.current?.setRoute(route);
  }, [route]);

  const refreshNow = useCallback(() => {
    controllerRef.current?.refreshNow();
  }, []);

  return { unread, livePollTick, refreshNow };
}
