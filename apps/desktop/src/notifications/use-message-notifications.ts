import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_TOAST_AUTO_DISMISS_MS,
  MAX_VISIBLE_TOASTS,
  createAlertEvaluatorState,
  createChimePlayer,
  evaluateIncomingAlert,
  loadAlertPreferences,
  saveAlertPreferences,
  type AlertEvaluationDecision,
  type AlertEvaluatorState,
  type AlertPreferences,
  type AudioContextFactory,
  type ChimePlayer,
} from "./sound-and-alerts";
import type { ToastItem } from "./toast-stack";

export type IncomingAlertMessage = Readonly<{
  id: string;
  threadId: string;
  title: string;
  preview?: string | undefined;
  senderName?: string | undefined;
  createdAt?: string | undefined;
  isOwnMessage?: boolean | undefined;
  tone?: ToastItem["tone"] | undefined;
  actionLabel?: string | undefined;
  hasAction?: boolean | undefined;
  nowMs?: number | undefined;
}>;

export type UseMessageNotificationsOptions = Readonly<{
  accountId: string;
  activeThreadId?: string | null | undefined;
  isSupportScreenOpen?: boolean | undefined;
  maxToasts?: number | undefined;
  autoDismissMs?: number | undefined;
  autoDismissActionableMs?: number | null | undefined;
  storage?: Pick<Storage, "getItem" | "setItem"> | null | undefined;
  audioContextFactory?: AudioContextFactory | undefined;
}>;

export type UseMessageNotificationsResult = Readonly<{
  preferences: AlertPreferences;
  toasts: readonly ToastItem[];
  isWindowFocused: boolean;
  updatePreferences: (patch: Partial<AlertPreferences>) => AlertPreferences;
  notifyIncoming: (message: IncomingAlertMessage) => AlertEvaluationDecision;
  dismissToast: (id: string) => void;
  dismissAllToasts: () => void;
  pauseToast: (id: string) => void;
  resumeToast: (id: string) => void;
  testChime: () => Promise<boolean>;
}>;

export type AutoDismissCandidate = Readonly<{
  hasAction?: boolean | undefined;
  onOpen?: (() => void) | undefined;
}>;

export type ToastQueueAction =
  | Readonly<{ type: "enqueue"; item: ToastItem; maxToasts: number }>
  | Readonly<{ type: "dismiss"; id: string }>
  | Readonly<{ type: "dismiss_all" }>
  | Readonly<{ type: "dismiss_thread"; threadId: string }>;

export type ToastQueueTransition = Readonly<{
  next: ToastItem[];
  evictedIds: string[];
}>;

export type ToastClock = Readonly<{
  now: () => number;
  setTimer: (callback: () => void, delayMs: number) => unknown;
  clearTimer: (handle: unknown) => void;
}>;

export type ToastTimingOptions = Readonly<{
  maxToasts: number;
  autoDismissMs: number;
  autoDismissActionableMs: number | null;
}>;

// The toast queue and its auto-dismiss timers, kept outside React so the hook's
// behaviour can be driven with a fake clock in node:test.
export type ToastController = Readonly<{
  getToasts: () => readonly ToastItem[];
  pendingTimerIds: () => string[];
  enqueue: (item: ToastItem, options: ToastTimingOptions) => void;
  dismiss: (id: string) => void;
  dismissAll: () => void;
  dismissThread: (threadId: string) => void;
  pause: (id: string) => void;
  resume: (id: string) => void;
  reset: () => void;
  dispose: () => void;
}>;

export type ActiveThreadView = Readonly<{
  isWindowFocused: boolean;
  isSupportScreenOpen: boolean;
  activeThreadId: string | null;
}>;

type ToastTimerEntry = {
  handle: unknown;
  remainingMs: number;
  startedAtMs: number;
  paused: boolean;
};

const SYSTEM_TOAST_CLOCK: ToastClock = {
  now: () => Date.now(),
  setTimer: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimer: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

const MIN_AUTO_DISMISS_MS = 250;

function readInitialWindowFocus(): boolean {
  if (typeof document === "undefined") {
    return true;
  }
  const visible = document.visibilityState !== "hidden";
  if (typeof document.hasFocus === "function") {
    return visible && document.hasFocus();
  }
  return visible;
}

function normalizeMaxToasts(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return MAX_VISIBLE_TOASTS;
  }
  return Math.max(1, Math.floor(value));
}

function normalizeAutoDismissMs(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_TOAST_AUTO_DISMISS_MS;
  }
  return Math.max(0, Math.floor(value));
}

export function shouldAutoDismissToast(
  item: AutoDismissCandidate,
  autoDismissMs: number,
  autoDismissActionableMs?: number | null,
): number | null {
  const isActionable =
    item.hasAction === true || typeof item.onOpen === "function";

  if (isActionable) {
    if (
      autoDismissActionableMs === undefined ||
      autoDismissActionableMs === null ||
      !Number.isFinite(autoDismissActionableMs) ||
      autoDismissActionableMs <= 0
    ) {
      return null;
    }
    return Math.max(MIN_AUTO_DISMISS_MS, Math.floor(autoDismissActionableMs));
  }

  if (!Number.isFinite(autoDismissMs) || autoDismissMs <= 0) {
    return null;
  }
  return Math.max(MIN_AUTO_DISMISS_MS, Math.floor(autoDismissMs));
}

export function toastQueueReducer(
  state: readonly ToastItem[],
  action: ToastQueueAction,
): ToastQueueTransition {
  switch (action.type) {
    case "enqueue": {
      const limit = normalizeMaxToasts(action.maxToasts);
      const withoutDuplicate = state.filter(
        (entry) => entry.id !== action.item.id,
      );
      const combined = [...withoutDuplicate, action.item];
      if (combined.length > limit) {
        const overflow = combined.length - limit;
        const evictedIds = combined.slice(0, overflow).map((entry) => entry.id);
        return {
          next: combined.slice(overflow),
          evictedIds,
        };
      }
      return {
        next: combined,
        evictedIds: [],
      };
    }
    case "dismiss": {
      const next: ToastItem[] = [];
      const evictedIds: string[] = [];
      for (const entry of state) {
        if (entry.id === action.id) {
          evictedIds.push(entry.id);
        } else {
          next.push(entry);
        }
      }
      return { next, evictedIds };
    }
    case "dismiss_all": {
      return {
        next: [],
        evictedIds: state.map((entry) => entry.id),
      };
    }
    case "dismiss_thread": {
      const targetThreadId = action.threadId.trim();
      if (targetThreadId.length === 0) {
        return { next: [...state], evictedIds: [] };
      }
      const next: ToastItem[] = [];
      const evictedIds: string[] = [];
      for (const entry of state) {
        if (entry.threadId === targetThreadId) {
          evictedIds.push(entry.id);
        } else {
          next.push(entry);
        }
      }
      return { next, evictedIds };
    }
  }
}

export function createToastController(
  onChange: (toasts: ToastItem[]) => void,
  clock: ToastClock = SYSTEM_TOAST_CLOCK,
): ToastController {
  let toasts: ToastItem[] = [];
  const timers = new Map<string, ToastTimerEntry>();

  const clearTimer = (id: string) => {
    const entry = timers.get(id);
    if (entry !== undefined && entry.handle !== null) {
      clock.clearTimer(entry.handle);
    }
    timers.delete(id);
  };

  const clearAllTimers = () => {
    for (const id of [...timers.keys()]) {
      clearTimer(id);
    }
  };

  const apply = (action: ToastQueueAction) => {
    const { next, evictedIds } = toastQueueReducer(toasts, action);
    for (const evictedId of evictedIds) {
      clearTimer(evictedId);
    }
    if (action.type !== "enqueue" && evictedIds.length === 0) {
      return;
    }
    toasts = next;
    onChange(next);
  };

  const startTimer = (id: string, durationMs: number) => {
    const handle = clock.setTimer(() => {
      timers.delete(id);
      apply({ type: "dismiss", id });
    }, durationMs);
    timers.set(id, {
      handle,
      remainingMs: durationMs,
      startedAtMs: clock.now(),
      paused: false,
    });
  };

  return {
    getToasts: () => toasts,
    pendingTimerIds: () =>
      [...timers.entries()]
        .filter(([, entry]) => entry.handle !== null)
        .map(([id]) => id),
    enqueue: (item, options) => {
      clearTimer(item.id);
      apply({ type: "enqueue", item, maxToasts: options.maxToasts });
      const durationMs = shouldAutoDismissToast(
        item,
        options.autoDismissMs,
        options.autoDismissActionableMs,
      );
      if (durationMs !== null) {
        startTimer(item.id, durationMs);
      }
    },
    dismiss: (id) => {
      apply({ type: "dismiss", id });
    },
    dismissAll: () => {
      clearAllTimers();
      apply({ type: "dismiss_all" });
    },
    dismissThread: (threadId) => {
      apply({ type: "dismiss_thread", threadId });
    },
    pause: (id) => {
      const entry = timers.get(id);
      if (entry === undefined || entry.paused) {
        return;
      }
      if (entry.handle !== null) {
        clock.clearTimer(entry.handle);
      }
      const elapsed = Math.max(0, clock.now() - entry.startedAtMs);
      entry.handle = null;
      entry.remainingMs = Math.max(
        MIN_AUTO_DISMISS_MS,
        entry.remainingMs - elapsed,
      );
      entry.paused = true;
    },
    resume: (id) => {
      const entry = timers.get(id);
      if (entry === undefined || !entry.paused) {
        return;
      }
      startTimer(id, entry.remainingMs);
    },
    reset: () => {
      clearAllTimers();
      if (toasts.length > 0) {
        toasts = [];
        onChange(toasts);
      }
    },
    dispose: clearAllTimers,
  };
}

// The thread whose toasts should go because the person is looking at it now.
export function activeThreadToDismiss(view: ActiveThreadView): string | null {
  if (!view.isWindowFocused || !view.isSupportScreenOpen) {
    return null;
  }
  const threadId = view.activeThreadId?.trim() ?? "";
  return threadId.length > 0 ? threadId : null;
}

export function toastItemFromMessage(message: IncomingAlertMessage): ToastItem {
  const hasAction =
    message.hasAction !== undefined
      ? message.hasAction
      : Boolean(message.actionLabel && message.actionLabel.trim().length > 0);
  return Object.freeze({
    id: message.id,
    threadId: message.threadId,
    title: message.title,
    preview: message.preview,
    senderName: message.senderName,
    createdAt: message.createdAt,
    tone: message.tone,
    actionLabel: message.actionLabel,
    hasAction,
  });
}

export type IncomingAlertContext = Readonly<{
  preferences: AlertPreferences;
  activeThreadId: string | null;
  isWindowFocused: boolean;
  isSupportScreenOpen: boolean;
  nowMs: number;
}>;

// What the hook does with one incoming message, minus the chime itself: decide,
// then queue the toast. The caller plays the chime when `decision.playSound`.
export function routeIncomingAlert(
  message: IncomingAlertMessage,
  context: IncomingAlertContext,
  evaluatorState: AlertEvaluatorState,
  controller: Pick<ToastController, "enqueue">,
  timing: ToastTimingOptions,
): AlertEvaluationDecision {
  const decision = evaluateIncomingAlert(
    {
      messageId: message.id,
      threadId: message.threadId,
      activeThreadId: context.activeThreadId,
      isWindowFocused: context.isWindowFocused,
      isSupportScreenOpen: context.isSupportScreenOpen,
      isOwnMessage: message.isOwnMessage === true,
      preferences: context.preferences,
      nowMs: message.nowMs ?? context.nowMs,
    },
    evaluatorState,
  );
  if (decision.showToast) {
    controller.enqueue(toastItemFromMessage(message), timing);
  }
  return decision;
}

export type AccountAlertState = Readonly<{
  preferences: AlertPreferences;
  evaluatorState: AlertEvaluatorState;
}>;

// A new account starts with its own saved preferences, an empty stack and a
// fresh evaluator, so nothing seen under the previous account carries over.
export function resetForAccount(
  accountId: string,
  storage: Pick<Storage, "getItem"> | null | undefined,
  controller: Pick<ToastController, "reset">,
): AccountAlertState {
  controller.reset();
  return {
    preferences: loadAlertPreferences(accountId, storage),
    evaluatorState: createAlertEvaluatorState(),
  };
}

export function useMessageNotifications({
  accountId,
  activeThreadId = null,
  isSupportScreenOpen = false,
  maxToasts,
  autoDismissMs,
  autoDismissActionableMs = null,
  storage,
  audioContextFactory,
}: UseMessageNotificationsOptions): UseMessageNotificationsResult {
  const effectiveMaxToasts = normalizeMaxToasts(maxToasts);
  const effectiveAutoDismissMs = normalizeAutoDismissMs(autoDismissMs);

  const [preferences, setPreferences] = useState<AlertPreferences>(() =>
    loadAlertPreferences(accountId, storage),
  );
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [isWindowFocused, setIsWindowFocused] = useState<boolean>(
    readInitialWindowFocus,
  );
  const [controller] = useState<ToastController>(() =>
    createToastController(setToasts),
  );

  const accountIdRef = useRef(accountId);
  const loadedAccountIdRef = useRef(accountId);
  const storageRef = useRef(storage);
  const preferencesRef = useRef(preferences);
  const activeThreadIdRef = useRef<string | null>(activeThreadId);
  const isSupportScreenOpenRef = useRef(isSupportScreenOpen);
  const maxToastsRef = useRef(effectiveMaxToasts);
  const autoDismissMsRef = useRef(effectiveAutoDismissMs);
  const autoDismissActionableMsRef = useRef<number | null>(
    autoDismissActionableMs,
  );
  const audioContextFactoryRef = useRef(audioContextFactory);
  const isWindowFocusedRef = useRef(isWindowFocused);

  const evaluatorStateRef = useRef<AlertEvaluatorState>(
    createAlertEvaluatorState(),
  );
  const playerRef = useRef<ChimePlayer | null>(null);
  const playerFactoryRef = useRef<AudioContextFactory | undefined>(
    audioContextFactory,
  );

  accountIdRef.current = accountId;
  storageRef.current = storage;
  activeThreadIdRef.current = activeThreadId;
  isSupportScreenOpenRef.current = isSupportScreenOpen;
  maxToastsRef.current = effectiveMaxToasts;
  autoDismissMsRef.current = effectiveAutoDismissMs;
  autoDismissActionableMsRef.current = autoDismissActionableMs;
  audioContextFactoryRef.current = audioContextFactory;

  const getChimePlayer = useCallback((): ChimePlayer => {
    const currentFactory = audioContextFactoryRef.current;
    if (
      playerRef.current !== null &&
      playerFactoryRef.current === currentFactory
    ) {
      return playerRef.current;
    }
    playerRef.current?.dispose();
    const nextPlayer = createChimePlayer(currentFactory);
    playerRef.current = nextPlayer;
    playerFactoryRef.current = currentFactory;
    return nextPlayer;
  }, []);

  useEffect(() => {
    const next = resetForAccount(accountId, storageRef.current, controller);
    loadedAccountIdRef.current = accountId;
    preferencesRef.current = next.preferences;
    setPreferences(next.preferences);
    evaluatorStateRef.current = next.evaluatorState;
  }, [accountId, controller]);

  useEffect(() => {
    if (typeof window === "undefined" && typeof document === "undefined") {
      return;
    }

    const updateFocus = (focused: boolean) => {
      isWindowFocusedRef.current = focused;
      setIsWindowFocused(focused);
    };

    const handleFocus = () => {
      const visible =
        typeof document === "undefined" ||
        document.visibilityState !== "hidden";
      updateFocus(visible);
    };

    const handleBlur = () => {
      updateFocus(false);
    };

    const handleVisibilityChange = () => {
      updateFocus(readInitialWindowFocus());
    };

    if (typeof window !== "undefined") {
      window.addEventListener("focus", handleFocus);
      window.addEventListener("blur", handleBlur);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", handleFocus);
        window.removeEventListener("blur", handleBlur);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener(
          "visibilitychange",
          handleVisibilityChange,
        );
      }
    };
  }, []);

  useEffect(() => {
    const threadId = activeThreadToDismiss({
      isWindowFocused,
      isSupportScreenOpen,
      activeThreadId,
    });
    if (threadId !== null) {
      controller.dismissThread(threadId);
    }
  }, [activeThreadId, isSupportScreenOpen, isWindowFocused, controller]);

  useEffect(() => {
    return () => {
      controller.dispose();
      playerRef.current?.dispose();
      playerRef.current = null;
    };
  }, [controller]);

  const updatePreferences = useCallback(
    (patch: Partial<AlertPreferences>): AlertPreferences => {
      const currentAccountId = accountIdRef.current;
      const basePrefs =
        loadedAccountIdRef.current === currentAccountId
          ? preferencesRef.current
          : loadAlertPreferences(currentAccountId, storageRef.current);
      const saved = saveAlertPreferences(
        currentAccountId,
        {
          ...basePrefs,
          ...patch,
        },
        storageRef.current,
      );
      loadedAccountIdRef.current = currentAccountId;
      preferencesRef.current = saved;
      setPreferences(saved);
      return saved;
    },
    [],
  );

  const notifyIncoming = useCallback(
    (message: IncomingAlertMessage): AlertEvaluationDecision => {
      const currentAccountId = accountIdRef.current;
      const activePrefs =
        loadedAccountIdRef.current === currentAccountId
          ? preferencesRef.current
          : loadAlertPreferences(currentAccountId, storageRef.current);

      const focusedNow =
        isWindowFocusedRef.current &&
        (typeof document === "undefined" ||
          document.visibilityState !== "hidden");

      const decision = routeIncomingAlert(
        message,
        {
          preferences: activePrefs,
          activeThreadId: activeThreadIdRef.current,
          isWindowFocused: focusedNow,
          isSupportScreenOpen: isSupportScreenOpenRef.current,
          nowMs: Date.now(),
        },
        evaluatorStateRef.current,
        controller,
        {
          maxToasts: maxToastsRef.current,
          autoDismissMs: autoDismissMsRef.current,
          autoDismissActionableMs: autoDismissActionableMsRef.current,
        },
      );

      if (decision.playSound) {
        void getChimePlayer().play(activePrefs.volume);
      }

      return decision;
    },
    [controller, getChimePlayer],
  );

  const testChime = useCallback(async (): Promise<boolean> => {
    const currentAccountId = accountIdRef.current;
    const activePrefs =
      loadedAccountIdRef.current === currentAccountId
        ? preferencesRef.current
        : loadAlertPreferences(currentAccountId, storageRef.current);
    return await getChimePlayer().play(activePrefs.volume);
  }, [getChimePlayer]);

  return {
    preferences,
    toasts,
    isWindowFocused,
    updatePreferences,
    notifyIncoming,
    dismissToast: controller.dismiss,
    dismissAllToasts: controller.dismissAll,
    pauseToast: controller.pause,
    resumeToast: controller.resume,
    testChime,
  };
}
