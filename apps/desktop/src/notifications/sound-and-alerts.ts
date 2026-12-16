export const ALERT_COOLDOWN_MS = 1200;
export const DEFAULT_ALERT_VOLUME = 0.55;
export const DEFAULT_TOAST_AUTO_DISMISS_MS = 6000;
export const MAX_VISIBLE_TOASTS = 3;
export const MAX_SEEN_MESSAGE_IDS = 200;
export const ALERT_PREFERENCES_STORAGE_PREFIX = "cv-manager-alerts:v1:";
export const CHIME_MAX_GAIN = 0.35;
export const AUDIO_RESUME_TIMEOUT_MS = 500;

export type ChimeNote = Readonly<{
  frequencyHz: number;
  offsetSec: number;
  durationSec: number;
  gainScale: number;
}>;

export const CHIME_NOTES: readonly ChimeNote[] = Object.freeze([
  Object.freeze({
    frequencyHz: 587.33,
    offsetSec: 0.005,
    durationSec: 0.15,
    gainScale: 1,
  }),
  Object.freeze({
    frequencyHz: 880,
    offsetSec: 0.11,
    durationSec: 0.22,
    gainScale: 0.9,
  }),
]);

export type AlertPreferences = Readonly<{
  soundEnabled: boolean;
  toastEnabled: boolean;
  volume: number;
}>;

export const DEFAULT_ALERT_PREFERENCES: AlertPreferences = Object.freeze({
  soundEnabled: true,
  toastEnabled: true,
  volume: DEFAULT_ALERT_VOLUME,
});

export type AlertDecisionReason =
  | "alert"
  | "invalid_message"
  | "own_message"
  | "duplicate"
  | "active_thread"
  | "cooldown"
  | "preferences_disabled";

export type IncomingAlertInput = Readonly<{
  messageId: string;
  threadId: string;
  activeThreadId: string | null;
  isWindowFocused: boolean;
  isSupportScreenOpen?: boolean | undefined;
  isOwnMessage: boolean;
  preferences: AlertPreferences;
  nowMs: number;
}>;

export type AlertEvaluatorState = {
  seenMessageIds: Set<string>;
  lastAlertAtMs: number | null;
};

export type AlertEvaluationDecision = Readonly<{
  playSound: boolean;
  showToast: boolean;
  reason: AlertDecisionReason;
  soundThrottled?: boolean | undefined;
}>;

export type AudioParamLike = {
  setValueAtTime(value: number, startTime: number): unknown;
  linearRampToValueAtTime(value: number, endTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
};

export type GainNodeLike = {
  readonly gain: AudioParamLike;
  connect(destination: unknown): unknown;
};

export type OscillatorNodeLike = {
  type: OscillatorType;
  readonly frequency: AudioParamLike;
  connect(destination: unknown): unknown;
  start(when?: number): void;
  stop(when?: number): void;
};

export type AudioContextLike = {
  readonly currentTime: number;
  readonly destination: unknown;
  readonly state?: string | undefined;
  resume?: (() => Promise<void>) | undefined;
  close?: (() => Promise<void>) | undefined;
  createOscillator(): OscillatorNodeLike;
  createGain(): GainNodeLike;
};

export type AudioContextFactory = () => AudioContextLike | null;

export type PlayChimeOptions = Readonly<{
  resumeTimeoutMs?: number | undefined;
  existingContext?: AudioContextLike | null | undefined;
  closeDelayMs?: number | undefined;
}>;

export type ChimePlayer = Readonly<{
  play(volume?: number): Promise<boolean>;
  dispose(): void;
}>;

type AudioContextConstructor = new () => AudioContext;

type AudioGlobalHost = {
  AudioContext?: AudioContextConstructor | undefined;
  webkitAudioContext?: AudioContextConstructor | undefined;
};

export function clampAlertVolume(volume: number): number {
  if (!Number.isFinite(volume)) {
    return DEFAULT_ALERT_VOLUME;
  }
  return Math.max(0, Math.min(1, volume));
}

export function normalizeAlertPreferences(raw: unknown): AlertPreferences {
  if (typeof raw !== "object" || raw === null) {
    return DEFAULT_ALERT_PREFERENCES;
  }
  const record = raw as Record<string, unknown>;
  const soundEnabled =
    typeof record.soundEnabled === "boolean"
      ? record.soundEnabled
      : DEFAULT_ALERT_PREFERENCES.soundEnabled;
  const toastEnabled =
    typeof record.toastEnabled === "boolean"
      ? record.toastEnabled
      : DEFAULT_ALERT_PREFERENCES.toastEnabled;
  const volume =
    typeof record.volume === "number"
      ? clampAlertVolume(record.volume)
      : DEFAULT_ALERT_VOLUME;

  return Object.freeze({
    soundEnabled,
    toastEnabled,
    volume,
  });
}

export function alertPreferencesStorageKey(accountId: string): string {
  const trimmed = accountId.trim();
  if (trimmed.length === 0) {
    return "";
  }
  return `${ALERT_PREFERENCES_STORAGE_PREFIX}${trimmed}`;
}

function resolveReadStorage(
  storage?: Pick<Storage, "getItem"> | null,
): Pick<Storage, "getItem"> | null {
  if (storage !== undefined) {
    return storage;
  }
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function resolveWriteStorage(
  storage?: Pick<Storage, "setItem"> | null,
): Pick<Storage, "setItem"> | null {
  if (storage !== undefined) {
    return storage;
  }
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadAlertPreferences(
  accountId: string,
  storage?: Pick<Storage, "getItem"> | null,
): AlertPreferences {
  const key = alertPreferencesStorageKey(accountId);
  if (key.length === 0) {
    return DEFAULT_ALERT_PREFERENCES;
  }
  const target = resolveReadStorage(storage);
  if (!target) {
    return DEFAULT_ALERT_PREFERENCES;
  }
  try {
    const raw = target.getItem(key);
    if (!raw) {
      return DEFAULT_ALERT_PREFERENCES;
    }
    return normalizeAlertPreferences(JSON.parse(raw));
  } catch {
    return DEFAULT_ALERT_PREFERENCES;
  }
}

export function saveAlertPreferences(
  accountId: string,
  prefs: AlertPreferences,
  storage?: Pick<Storage, "setItem"> | null,
): AlertPreferences {
  const normalized = normalizeAlertPreferences(prefs);
  const key = alertPreferencesStorageKey(accountId);
  if (key.length === 0) {
    return normalized;
  }
  const target = resolveWriteStorage(storage);
  if (target) {
    try {
      target.setItem(key, JSON.stringify(normalized));
    } catch {
      // Ignore storage quota or restricted-mode errors.
    }
  }
  return normalized;
}

export function createAlertEvaluatorState(): AlertEvaluatorState {
  return {
    seenMessageIds: new Set<string>(),
    lastAlertAtMs: null,
  };
}

function recordSeenMessageId(
  seenMessageIds: Set<string>,
  messageId: string,
): boolean {
  if (seenMessageIds.has(messageId)) {
    return false;
  }
  seenMessageIds.add(messageId);
  while (seenMessageIds.size > MAX_SEEN_MESSAGE_IDS) {
    const oldest = seenMessageIds.values().next().value;
    if (oldest === undefined) {
      break;
    }
    seenMessageIds.delete(oldest);
  }
  return true;
}

function decision(
  playSound: boolean,
  showToast: boolean,
  reason: AlertDecisionReason,
  soundThrottled = false,
): AlertEvaluationDecision {
  return Object.freeze({ playSound, showToast, reason, soundThrottled });
}

export function evaluateIncomingAlert(
  input: IncomingAlertInput,
  state: AlertEvaluatorState,
): AlertEvaluationDecision {
  const normalizedMessageId = input.messageId.trim();
  if (normalizedMessageId.length === 0) {
    return decision(false, false, "invalid_message", false);
  }

  if (input.isOwnMessage) {
    recordSeenMessageId(state.seenMessageIds, normalizedMessageId);
    return decision(false, false, "own_message", false);
  }

  if (!recordSeenMessageId(state.seenMessageIds, normalizedMessageId)) {
    return decision(false, false, "duplicate", false);
  }

  const normalizedThreadId = input.threadId.trim();
  const normalizedActiveThreadId =
    input.activeThreadId !== null ? input.activeThreadId.trim() : "";
  const isSupportScreenOpen = input.isSupportScreenOpen === true;
  const viewingActiveFocusedThread =
    normalizedThreadId.length > 0 &&
    normalizedActiveThreadId === normalizedThreadId &&
    input.isWindowFocused &&
    isSupportScreenOpen;

  if (viewingActiveFocusedThread) {
    return decision(false, false, "active_thread", false);
  }

  const wantsSound = input.preferences.soundEnabled;
  const wantsToast = input.preferences.toastEnabled;
  if (!wantsSound && !wantsToast) {
    return decision(false, false, "preferences_disabled", false);
  }

  let soundThrottled = false;
  if (
    wantsSound &&
    state.lastAlertAtMs !== null &&
    Number.isFinite(state.lastAlertAtMs) &&
    Number.isFinite(input.nowMs)
  ) {
    const elapsedMs = input.nowMs - state.lastAlertAtMs;
    if (elapsedMs >= 0 && elapsedMs < ALERT_COOLDOWN_MS) {
      soundThrottled = true;
    }
  }

  const playSound = wantsSound && !soundThrottled;
  const showToast = wantsToast;

  if (playSound && Number.isFinite(input.nowMs)) {
    state.lastAlertAtMs = input.nowMs;
  }

  if (!playSound && !showToast) {
    return decision(false, false, "cooldown", soundThrottled);
  }

  return decision(playSound, showToast, "alert", soundThrottled);
}

export function createDefaultAudioContext(): AudioContextLike | null {
  const host = globalThis as unknown as AudioGlobalHost;
  const Ctor = host.AudioContext ?? host.webkitAudioContext;
  if (typeof Ctor !== "function") {
    return null;
  }
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

function readAudioState(ctx: AudioContextLike): string | undefined {
  return ctx.state;
}

function safeCloseAudioContext(ctx: AudioContextLike | null | undefined): void {
  if (
    !ctx ||
    readAudioState(ctx) === "closed" ||
    typeof ctx.close !== "function"
  ) {
    return;
  }
  try {
    void Promise.resolve(ctx.close()).catch(() => undefined);
  } catch {
    // Ignore synchronous close errors from mock or restricted contexts.
  }
}

function unrefTimer(timer: unknown): void {
  if (
    typeof timer === "object" &&
    timer !== null &&
    "unref" in timer &&
    typeof (timer as { unref?: unknown }).unref === "function"
  ) {
    (timer as { unref: () => void }).unref();
  }
}

async function resumeAudioContextWithTimeout(
  ctx: AudioContextLike,
  timeoutMs: number,
): Promise<boolean> {
  if (readAudioState(ctx) !== "suspended" || typeof ctx.resume !== "function") {
    return true;
  }

  const safeTimeoutMs = Number.isFinite(timeoutMs)
    ? Math.max(0, Math.floor(timeoutMs))
    : AUDIO_RESUME_TIMEOUT_MS;

  const timerRef: { id: ReturnType<typeof setTimeout> | null } = { id: null };
  try {
    let resumePromise: Promise<void>;
    try {
      resumePromise = Promise.resolve(ctx.resume());
    } catch {
      return false;
    }

    const resumeOutcome = resumePromise.then(
      () => true,
      () => false,
    );

    const timeoutOutcome = new Promise<boolean>((resolve) => {
      timerRef.id = setTimeout(() => {
        timerRef.id = null;
        resolve(false);
      }, safeTimeoutMs);
    });

    return await Promise.race([resumeOutcome, timeoutOutcome]);
  } finally {
    if (timerRef.id !== null) {
      clearTimeout(timerRef.id);
      timerRef.id = null;
    }
  }
}

export async function playChimeOffline(
  volume?: number,
  audioContextFactory?: AudioContextFactory,
  options?: PlayChimeOptions,
): Promise<boolean> {
  const effectiveVolume = clampAlertVolume(volume ?? DEFAULT_ALERT_VOLUME);
  if (effectiveVolume <= 0) {
    return false;
  }

  const hasExistingContext =
    options?.existingContext !== undefined && options.existingContext !== null;
  const ownsContext = !hasExistingContext;
  const resumeTimeoutMs = options?.resumeTimeoutMs ?? AUDIO_RESUME_TIMEOUT_MS;

  let ctx: AudioContextLike | null = null;
  if (hasExistingContext) {
    ctx = options.existingContext ?? null;
  } else {
    try {
      ctx = audioContextFactory
        ? audioContextFactory()
        : createDefaultAudioContext();
    } catch {
      return false;
    }
  }

  if (!ctx) {
    return false;
  }

  let closeScheduled = false;
  try {
    if (readAudioState(ctx) === "closed") {
      return false;
    }

    const resumed = await resumeAudioContextWithTimeout(ctx, resumeTimeoutMs);
    if (!resumed || readAudioState(ctx) === "closed") {
      return false;
    }

    const baseTime = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
    const peakGain = Math.max(0.001, effectiveVolume * CHIME_MAX_GAIN);
    let maxEndOffsetSec = 0;

    for (const note of CHIME_NOTES) {
      const startAt = baseTime + note.offsetSec;
      const attackEnd = startAt + 0.012;
      const endAt = startAt + note.durationSec;
      const notePeak = Math.max(0.001, peakGain * note.gainScale);

      const oscillator = ctx.createOscillator();
      const gainNode = ctx.createGain();

      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(note.frequencyHz, startAt);

      gainNode.gain.setValueAtTime(0.0001, startAt);
      gainNode.gain.linearRampToValueAtTime(notePeak, attackEnd);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, endAt);

      oscillator.connect(gainNode);
      gainNode.connect(ctx.destination);

      oscillator.start(startAt);
      oscillator.stop(endAt + 0.01);

      const finishOffset = note.offsetSec + note.durationSec + 0.05;
      if (finishOffset > maxEndOffsetSec) {
        maxEndOffsetSec = finishOffset;
      }
    }

    if (ownsContext && typeof ctx.close === "function") {
      const defaultDelayMs = Math.ceil(maxEndOffsetSec * 1000) + 50;
      const closeDelayMs =
        options?.closeDelayMs !== undefined &&
        Number.isFinite(options.closeDelayMs)
          ? Math.max(0, Math.floor(options.closeDelayMs))
          : defaultDelayMs;

      if (closeDelayMs === 0) {
        safeCloseAudioContext(ctx);
      } else {
        const targetCtx = ctx;
        const timer = setTimeout(() => {
          safeCloseAudioContext(targetCtx);
        }, closeDelayMs);
        unrefTimer(timer);
      }
      closeScheduled = true;
    }

    return true;
  } catch {
    return false;
  } finally {
    if (ownsContext && !closeScheduled) {
      safeCloseAudioContext(ctx);
    }
  }
}

export function createChimePlayer(
  audioContextFactory?: AudioContextFactory,
  resumeTimeoutMs: number = AUDIO_RESUME_TIMEOUT_MS,
): ChimePlayer {
  const state: {
    cachedContext: AudioContextLike | null;
    disposed: boolean;
  } = {
    cachedContext: null,
    disposed: false,
  };

  const isDisposed = (): boolean => state.disposed;

  const getOrCreateContext = (): AudioContextLike | null => {
    if (isDisposed()) {
      return null;
    }
    if (
      state.cachedContext &&
      readAudioState(state.cachedContext) !== "closed"
    ) {
      return state.cachedContext;
    }
    state.cachedContext = null;
    try {
      const created = audioContextFactory
        ? audioContextFactory()
        : createDefaultAudioContext();
      if (!created || readAudioState(created) === "closed") {
        return null;
      }
      state.cachedContext = created;
      return created;
    } catch {
      return null;
    }
  };

  return Object.freeze({
    async play(volume?: number): Promise<boolean> {
      if (isDisposed()) {
        return false;
      }
      const effectiveVolume = clampAlertVolume(volume ?? DEFAULT_ALERT_VOLUME);
      if (effectiveVolume <= 0) {
        return false;
      }
      const ctx = getOrCreateContext();
      if (!ctx) {
        return false;
      }
      const played = await playChimeOffline(effectiveVolume, undefined, {
        existingContext: ctx,
        resumeTimeoutMs,
      });
      if (isDisposed()) {
        if (state.cachedContext === ctx) {
          state.cachedContext = null;
        }
        safeCloseAudioContext(ctx);
        return false;
      }
      if (!played || readAudioState(ctx) === "closed") {
        if (state.cachedContext === ctx) {
          state.cachedContext = null;
        }
        safeCloseAudioContext(ctx);
      }
      return played;
    },
    dispose(): void {
      state.disposed = true;
      const ctx = state.cachedContext;
      state.cachedContext = null;
      safeCloseAudioContext(ctx);
    },
  });
}
