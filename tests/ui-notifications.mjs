import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import {
  ALERT_COOLDOWN_MS,
  ALERT_PREFERENCES_STORAGE_PREFIX,
  AUDIO_RESUME_TIMEOUT_MS,
  CHIME_MAX_GAIN,
  CHIME_NOTES,
  DEFAULT_ALERT_PREFERENCES,
  DEFAULT_ALERT_VOLUME,
  DEFAULT_TOAST_AUTO_DISMISS_MS,
  MAX_SEEN_MESSAGE_IDS,
  MAX_VISIBLE_TOASTS,
  alertPreferencesStorageKey,
  clampAlertVolume,
  createAlertEvaluatorState,
  createChimePlayer,
  createDefaultAudioContext,
  evaluateIncomingAlert,
  loadAlertPreferences,
  normalizeAlertPreferences,
  playChimeOffline,
  saveAlertPreferences,
} from "../apps/desktop/src/notifications/sound-and-alerts.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".css")) {
      return {
        url: "data:text/javascript,export default {};",
        shortCircuit: true,
      };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const base = path.resolve(parentDir, specifier);
      if (!existsSync(base)) {
        for (const ext of [".ts", ".tsx", ".js", ".mjs"]) {
          if (existsSync(base + ext)) {
            return { url: pathToFileURL(base + ext).href, shortCircuit: true };
          }
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const filePath = fileURLToPath(url);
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
    return nextLoad(url, context);
  },
});

const {
  ToastStack,
  findNewestAddedToast,
  formatToastAnnouncement,
  handleToastKeyDown,
  resolveAnnouncedToast,
  resolveNextToastFocusTarget,
  shouldResumeToastTimer,
} = await import("../apps/desktop/src/notifications/toast-stack.tsx");

const {
  activeThreadToDismiss,
  createToastController,
  resetForAccount,
  routeIncomingAlert,
  shouldAutoDismissToast,
  toastItemFromMessage,
  toastQueueReducer,
  useMessageNotifications,
} =
  await import("../apps/desktop/src/notifications/use-message-notifications.ts");

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const NOTIFICATIONS_DIR = path.join(
  REPO_ROOT,
  "apps",
  "desktop",
  "src",
  "notifications",
);

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  const writes = [];
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      writes.push([key, String(value)]);
      map.set(key, String(value));
    },
    dump() {
      return Object.fromEntries(map);
    },
    writeCount() {
      return writes.length;
    },
  };
}

function makeAlertInput(overrides = {}) {
  return {
    messageId: "msg-1",
    threadId: "thread-other",
    activeThreadId: "thread-active",
    isWindowFocused: true,
    isSupportScreenOpen: true,
    isOwnMessage: false,
    preferences: DEFAULT_ALERT_PREFERENCES,
    nowMs: 10_000,
    ...overrides,
  };
}

function createMockAudioContext(options = {}) {
  const {
    initialState = "running",
    currentTime = 1.25,
    resumeImpl = null,
    includeClose = true,
    throwOnCreateOscillator = false,
  } = options;
  const destination = { kind: "mock-destination" };
  const oscillators = [];
  const gainNodes = [];
  let resumeCalls = 0;
  let closeCalls = 0;

  const ctx = {
    state: initialState,
    currentTime,
    destination,
    async resume() {
      resumeCalls += 1;
      if (resumeImpl) {
        await resumeImpl(ctx);
      } else {
        ctx.state = "running";
      }
    },
    createOscillator() {
      if (throwOnCreateOscillator) {
        throw new Error("oscillator failure");
      }
      const osc = {
        type: "",
        frequencyCalls: [],
        connections: [],
        startCalls: [],
        stopCalls: [],
        frequency: {
          setValueAtTime(value, startTime) {
            osc.frequencyCalls.push({ method: "set", value, startTime });
          },
          linearRampToValueAtTime(value, endTime) {
            osc.frequencyCalls.push({ method: "linear", value, endTime });
          },
          exponentialRampToValueAtTime(value, endTime) {
            osc.frequencyCalls.push({ method: "exponential", value, endTime });
          },
        },
        connect(target) {
          osc.connections.push(target);
          return target;
        },
        start(when) {
          osc.startCalls.push(when);
        },
        stop(when) {
          osc.stopCalls.push(when);
        },
      };
      oscillators.push(osc);
      return osc;
    },
    createGain() {
      const node = {
        gainCalls: [],
        connections: [],
        gain: {
          setValueAtTime(value, startTime) {
            node.gainCalls.push({ method: "set", value, startTime });
          },
          linearRampToValueAtTime(value, endTime) {
            node.gainCalls.push({ method: "linear", value, endTime });
          },
          exponentialRampToValueAtTime(value, endTime) {
            node.gainCalls.push({ method: "exponential", value, endTime });
          },
        },
        connect(target) {
          node.connections.push(target);
          return target;
        },
      };
      gainNodes.push(node);
      return node;
    },
    inspect() {
      return {
        destination,
        oscillators,
        gainNodes,
        resumeCalls,
        closeCalls,
      };
    },
  };

  if (includeClose) {
    ctx.close = async () => {
      closeCalls += 1;
      ctx.state = "closed";
    };
  }

  return ctx;
}

function collectFilesRecursively(dir, skipDirs = new Set()) {
  if (!existsSync(dir)) {
    return [];
  }
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) {
        continue;
      }
      results.push(
        ...collectFilesRecursively(path.join(dir, entry.name), skipDirs),
      );
    } else {
      results.push(path.join(dir, entry.name));
    }
  }
  return results;
}

function createKeyEvent(overrides = {}) {
  let preventDefaultCalls = 0;
  let stopPropagationCalls = 0;
  return {
    key: "Escape",
    shiftKey: false,
    isComposing: false,
    ...overrides,
    preventDefault() {
      preventDefaultCalls += 1;
    },
    stopPropagation() {
      stopPropagationCalls += 1;
    },
    counts() {
      return { preventDefaultCalls, stopPropagationCalls };
    },
  };
}

// The live region is always rendered; the <section> landmark only while toasts are shown.
function splitToastStackMarkup(html) {
  const liveMatch = html.match(
    /^<div\b([^>]*)>([\s\S]*?)<\/div>(?:<section\b([^>]*)>([\s\S]*)<\/section>)?$/u,
  );
  assert.ok(
    liveMatch,
    `expected <div class="cv-toast-live-region"> optionally followed by <section class="cv-toast-stack">, got:\n${html}`,
  );
  const spoken = liveMatch[2].match(/^<span>([^<]*)<\/span>$/u);
  return {
    liveAttrs: liveMatch[1],
    liveInnerHtml: liveMatch[2],
    liveText: spoken ? spoken[1] : liveMatch[2],
    stackAttrs: liveMatch[3] ?? null,
    stackInnerHtml: liveMatch[4] ?? null,
  };
}

// A manual clock for the toast timers, so auto-dismiss runs without waiting.
function createFakeClock(startMs = 0) {
  let nowMs = startMs;
  let nextHandle = 1;
  const pending = new Map();
  return {
    now: () => nowMs,
    setTimer(callback, delayMs) {
      const handle = nextHandle;
      nextHandle += 1;
      pending.set(handle, { callback, dueMs: nowMs + delayMs });
      return handle;
    },
    clearTimer(handle) {
      pending.delete(handle);
    },
    pendingCount: () => pending.size,
    advance(ms) {
      const targetMs = nowMs + ms;
      for (;;) {
        let due = null;
        for (const [handle, timer] of pending) {
          if (
            timer.dueMs <= targetMs &&
            (due === null || timer.dueMs < due.timer.dueMs)
          ) {
            due = { handle, timer };
          }
        }
        if (due === null) {
          break;
        }
        pending.delete(due.handle);
        nowMs = due.timer.dueMs;
        due.timer.callback();
      }
      nowMs = targetMs;
    },
  };
}

function createRecordingController(clock) {
  const changes = [];
  const controller = createToastController((next) => {
    changes.push(next.map((item) => item.id));
  }, clock);
  return {
    controller,
    changes,
    ids: () => controller.getToasts().map((item) => item.id),
  };
}

const TOAST_TIMING = Object.freeze({
  maxToasts: 3,
  autoDismissMs: 6000,
  autoDismissActionableMs: null,
});

test("notification constants enforce contract defaults", () => {
  assert.equal(ALERT_COOLDOWN_MS, 1200);
  assert.equal(DEFAULT_ALERT_VOLUME, 0.55);
  assert.equal(AUDIO_RESUME_TIMEOUT_MS, 500);
  assert.ok(
    DEFAULT_ALERT_VOLUME >= 0.4 && DEFAULT_ALERT_VOLUME <= 0.65,
    `expected moderate default volume in [0.4, 0.65], got ${DEFAULT_ALERT_VOLUME}`,
  );
  assert.equal(DEFAULT_TOAST_AUTO_DISMISS_MS, 6000);
  assert.equal(MAX_VISIBLE_TOASTS, 3);
  assert.equal(MAX_SEEN_MESSAGE_IDS, 200);
  assert.ok(CHIME_MAX_GAIN > 0 && CHIME_MAX_GAIN <= 0.5);
  assert.ok(CHIME_NOTES.length >= 2);
  assert.deepEqual(DEFAULT_ALERT_PREFERENCES, {
    soundEnabled: true,
    toastEnabled: true,
    volume: 0.55,
  });
});

test("evaluateIncomingAlert deduplicates repeated message IDs and bounds seen history", () => {
  const state = createAlertEvaluatorState();

  const first = evaluateIncomingAlert(
    makeAlertInput({ messageId: "msg-dup-1", nowMs: 10_000 }),
    state,
  );
  assert.deepEqual(first, {
    playSound: true,
    showToast: true,
    reason: "alert",
    soundThrottled: false,
  });

  // Repeat of the exact same ID even well past the 1200ms cooldown is suppressed.
  const second = evaluateIncomingAlert(
    makeAlertInput({ messageId: "msg-dup-1", nowMs: 25_000 }),
    state,
  );
  assert.deepEqual(second, {
    playSound: false,
    showToast: false,
    reason: "duplicate",
    soundThrottled: false,
  });

  // Whitespace-padded duplicate ID is still deduplicated.
  const padded = evaluateIncomingAlert(
    makeAlertInput({ messageId: "  msg-dup-1  ", nowMs: 30_000 }),
    state,
  );
  assert.deepEqual(padded, {
    playSound: false,
    showToast: false,
    reason: "duplicate",
    soundThrottled: false,
  });

  // Empty or whitespace-only message ID is rejected cleanly.
  assert.deepEqual(
    evaluateIncomingAlert(
      makeAlertInput({ messageId: "   ", nowMs: 35_000 }),
      state,
    ),
    {
      playSound: false,
      showToast: false,
      reason: "invalid_message",
      soundThrottled: false,
    },
  );

  // Bounded seen set evicts oldest IDs past MAX_SEEN_MESSAGE_IDS.
  const boundedState = createAlertEvaluatorState();
  for (let i = 0; i < MAX_SEEN_MESSAGE_IDS + 5; i += 1) {
    evaluateIncomingAlert(
      makeAlertInput({
        messageId: `bounded-${i}`,
        nowMs: 10_000 + i * ALERT_COOLDOWN_MS,
      }),
      boundedState,
    );
  }
  assert.equal(boundedState.seenMessageIds.size, MAX_SEEN_MESSAGE_IDS);
  assert.equal(boundedState.seenMessageIds.has("bounded-0"), false);
  assert.equal(
    boundedState.seenMessageIds.has(`bounded-${MAX_SEEN_MESSAGE_IDS + 4}`),
    true,
  );
});

test("Finding #5: 1200ms cooldown throttles ONLY sound while still showing toasts, and never throttles toast-only users", () => {
  const state = createAlertEvaluatorState();

  // 3 messages from 3 distinct threads within < 1200ms:
  // #1 plays sound + shows toast; #2 and #3 throttle ONLY sound while still showing toast.
  const first = evaluateIncomingAlert(
    makeAlertInput({
      messageId: "msg-c1",
      threadId: "thread-1",
      nowMs: 10_000,
    }),
    state,
  );
  assert.deepEqual(first, {
    playSound: true,
    showToast: true,
    reason: "alert",
    soundThrottled: false,
  });
  assert.equal(state.lastAlertAtMs, 10_000);

  const second = evaluateIncomingAlert(
    makeAlertInput({
      messageId: "msg-c2",
      threadId: "thread-2",
      nowMs: 10_300,
    }),
    state,
  );
  assert.deepEqual(second, {
    playSound: false,
    showToast: true,
    reason: "alert",
    soundThrottled: true,
  });
  assert.equal(state.lastAlertAtMs, 10_000);

  const third = evaluateIncomingAlert(
    makeAlertInput({
      messageId: "msg-c3",
      threadId: "thread-3",
      nowMs: 11_199,
    }),
    state,
  );
  assert.deepEqual(third, {
    playSound: false,
    showToast: true,
    reason: "alert",
    soundThrottled: true,
  });
  assert.equal(state.lastAlertAtMs, 10_000);

  // At >= 1200ms elapsed, sound plays again and advances lastAlertAtMs.
  const fourth = evaluateIncomingAlert(
    makeAlertInput({
      messageId: "msg-c4",
      threadId: "thread-1",
      nowMs: 11_200,
    }),
    state,
  );
  assert.deepEqual(fourth, {
    playSound: true,
    showToast: true,
    reason: "alert",
    soundThrottled: false,
  });
  assert.equal(state.lastAlertAtMs, 11_200);

  // Sound-only user within cooldown gets reason: "cooldown" and soundThrottled: true.
  const soundOnlyThrottled = evaluateIncomingAlert(
    makeAlertInput({
      messageId: "msg-c5",
      threadId: "thread-2",
      preferences: { soundEnabled: true, toastEnabled: false, volume: 0.55 },
      nowMs: 12_399,
    }),
    state,
  );
  assert.deepEqual(soundOnlyThrottled, {
    playSound: false,
    showToast: false,
    reason: "cooldown",
    soundThrottled: true,
  });

  // Cooldown-throttled ID stays recorded as seen if re-polled later.
  assert.deepEqual(
    evaluateIncomingAlert(
      makeAlertInput({ messageId: "msg-c5", nowMs: 20_000 }),
      state,
    ),
    {
      playSound: false,
      showToast: false,
      reason: "duplicate",
      soundThrottled: false,
    },
  );

  // Toast-only user (soundEnabled: false, toastEnabled: true): consecutive toasts are NEVER throttled
  // and never advance lastAlertAtMs.
  const toastOnlyState = createAlertEvaluatorState();
  const toastOnlyPrefs = {
    soundEnabled: false,
    toastEnabled: true,
    volume: 0.55,
  };
  for (let i = 0; i < 4; i += 1) {
    assert.deepEqual(
      evaluateIncomingAlert(
        makeAlertInput({
          messageId: `toast-only-${i}`,
          threadId: `thread-${i}`,
          preferences: toastOnlyPrefs,
          nowMs: 50_000 + i * 50,
        }),
        toastOnlyState,
      ),
      {
        playSound: false,
        showToast: true,
        reason: "alert",
        soundThrottled: false,
      },
    );
  }
  assert.equal(toastOnlyState.lastAlertAtMs, null);
});

test("Finding #6: isSupportScreenOpen defaults to false so omitted prop never swallows alerts", () => {
  const state = createAlertEvaluatorState();

  // Omitting isSupportScreenOpen with matching activeThreadId and focused window STILL alerts.
  const omittedInput = {
    messageId: "msg-omitted-open",
    threadId: "thread-A",
    activeThreadId: "thread-A",
    isWindowFocused: true,
    isOwnMessage: false,
    preferences: DEFAULT_ALERT_PREFERENCES,
    nowMs: 10_000,
  };
  assert.deepEqual(evaluateIncomingAlert(omittedInput, state), {
    playSound: true,
    showToast: true,
    reason: "alert",
    soundThrottled: false,
  });

  // Explicitly passing isSupportScreenOpen: true + matching thread + focused window stays silent.
  const silentState = createAlertEvaluatorState();
  const silent = evaluateIncomingAlert(
    makeAlertInput({
      messageId: "msg-active-1",
      threadId: "thread-A",
      activeThreadId: "thread-A",
      isWindowFocused: true,
      isSupportScreenOpen: true,
      nowMs: 10_000,
    }),
    silentState,
  );
  assert.deepEqual(silent, {
    playSound: false,
    showToast: false,
    reason: "active_thread",
    soundThrottled: false,
  });
  assert.equal(silentState.lastAlertAtMs, null);

  // Re-polling the silently read message after window blurs must NOT fire retroactively.
  assert.deepEqual(
    evaluateIncomingAlert(
      makeAlertInput({
        messageId: "msg-active-1",
        threadId: "thread-A",
        activeThreadId: "thread-A",
        isWindowFocused: false,
        isSupportScreenOpen: true,
        nowMs: 10_100,
      }),
      silentState,
    ),
    {
      playSound: false,
      showToast: false,
      reason: "duplicate",
      soundThrottled: false,
    },
  );

  // Same thread when window is UNFOCUSED alerts cleanly (and active-thread silence did not consume cooldown).
  assert.deepEqual(
    evaluateIncomingAlert(
      makeAlertInput({
        messageId: "msg-unfocused",
        threadId: "thread-A",
        activeThreadId: "thread-A",
        isWindowFocused: false,
        isSupportScreenOpen: true,
        nowMs: 10_200,
      }),
      silentState,
    ),
    {
      playSound: true,
      showToast: true,
      reason: "alert",
      soundThrottled: false,
    },
  );

  // Same thread when isSupportScreenOpen is explicitly false alerts cleanly.
  assert.deepEqual(
    evaluateIncomingAlert(
      makeAlertInput({
        messageId: "msg-other-screen",
        threadId: "thread-A",
        activeThreadId: "thread-A",
        isWindowFocused: true,
        isSupportScreenOpen: false,
        nowMs: 11_400,
      }),
      silentState,
    ),
    {
      playSound: true,
      showToast: true,
      reason: "alert",
      soundThrottled: false,
    },
  );

  // Different thread while focused on support screen alerts cleanly.
  assert.deepEqual(
    evaluateIncomingAlert(
      makeAlertInput({
        messageId: "msg-other-thread",
        threadId: "thread-B",
        activeThreadId: "thread-A",
        isWindowFocused: true,
        isSupportScreenOpen: true,
        nowMs: 12_600,
      }),
      silentState,
    ),
    {
      playSound: true,
      showToast: true,
      reason: "alert",
      soundThrottled: false,
    },
  );

  // No active thread selected while focused alerts cleanly.
  assert.deepEqual(
    evaluateIncomingAlert(
      makeAlertInput({
        messageId: "msg-no-active",
        threadId: "thread-C",
        activeThreadId: null,
        isWindowFocused: true,
        isSupportScreenOpen: true,
        nowMs: 13_800,
      }),
      silentState,
    ),
    {
      playSound: true,
      showToast: true,
      reason: "alert",
      soundThrottled: false,
    },
  );
});

test("evaluateIncomingAlert ignores own messages and respects sound/toast toggles independently", () => {
  const state = createAlertEvaluatorState();

  assert.deepEqual(
    evaluateIncomingAlert(
      makeAlertInput({
        messageId: "msg-own",
        isOwnMessage: true,
        isWindowFocused: false,
        nowMs: 10_000,
      }),
      state,
    ),
    {
      playSound: false,
      showToast: false,
      reason: "own_message",
      soundThrottled: false,
    },
  );
  assert.equal(state.lastAlertAtMs, null);
  assert.equal(state.seenMessageIds.has("msg-own"), true);

  // Sound-only toggle.
  assert.deepEqual(
    evaluateIncomingAlert(
      makeAlertInput({
        messageId: "msg-sound-only",
        preferences: { soundEnabled: true, toastEnabled: false, volume: 0.55 },
        nowMs: 10_100,
      }),
      state,
    ),
    {
      playSound: true,
      showToast: false,
      reason: "alert",
      soundThrottled: false,
    },
  );

  // Toast-only toggle immediately after sound-only works without cooldown interference.
  assert.deepEqual(
    evaluateIncomingAlert(
      makeAlertInput({
        messageId: "msg-toast-only",
        preferences: { soundEnabled: false, toastEnabled: true, volume: 0.55 },
        nowMs: 10_200,
      }),
      state,
    ),
    {
      playSound: false,
      showToast: true,
      reason: "alert",
      soundThrottled: false,
    },
  );
  assert.equal(state.lastAlertAtMs, 10_100);

  // Both disabled -> preferences_disabled without advancing cooldown.
  assert.deepEqual(
    evaluateIncomingAlert(
      makeAlertInput({
        messageId: "msg-both-off",
        preferences: { soundEnabled: false, toastEnabled: false, volume: 0.55 },
        nowMs: 13_000,
      }),
      state,
    ),
    {
      playSound: false,
      showToast: false,
      reason: "preferences_disabled",
      soundThrottled: false,
    },
  );
  assert.equal(state.lastAlertAtMs, 10_100);

  // Re-enabling immediately after preferences_disabled fires cleanly.
  assert.deepEqual(
    evaluateIncomingAlert(
      makeAlertInput({
        messageId: "msg-back-on",
        preferences: { soundEnabled: true, toastEnabled: true, volume: 0.55 },
        nowMs: 13_100,
      }),
      state,
    ),
    {
      playSound: true,
      showToast: true,
      reason: "alert",
      soundThrottled: false,
    },
  );
});

test("playChimeOffline synthesizes offline Web Audio chime and respects clamped volume", async () => {
  const moderateCtx = createMockAudioContext({ currentTime: 2.0 });
  const playedModerate = await playChimeOffline(undefined, () => moderateCtx, {
    closeDelayMs: 0,
  });
  assert.equal(playedModerate, true);

  const moderate = moderateCtx.inspect();
  assert.equal(moderate.oscillators.length, CHIME_NOTES.length);
  assert.equal(moderate.gainNodes.length, CHIME_NOTES.length);

  for (let i = 0; i < CHIME_NOTES.length; i += 1) {
    const note = CHIME_NOTES[i];
    const osc = moderate.oscillators[i];
    const gain = moderate.gainNodes[i];
    assert.equal(osc.type, "sine");
    assert.equal(osc.frequencyCalls[0]?.value, note.frequencyHz);
    assert.deepEqual(osc.connections, [gain]);
    assert.deepEqual(gain.connections, [moderate.destination]);
    assert.equal(osc.startCalls.length, 1);
    assert.equal(osc.stopCalls.length, 1);
    assert.ok(osc.stopCalls[0] > osc.startCalls[0]);

    const linearRamp = gain.gainCalls.find((call) => call.method === "linear");
    const expectedPeak = Math.max(
      0.001,
      DEFAULT_ALERT_VOLUME * CHIME_MAX_GAIN * note.gainScale,
    );
    assert.ok(linearRamp, "expected attack linear ramp on gain node");
    assert.ok(
      Math.abs(linearRamp.value - expectedPeak) < 1e-9,
      `expected peak ${expectedPeak}, got ${linearRamp.value}`,
    );
  }

  const softCtx = createMockAudioContext();
  const fullCtx = createMockAudioContext();
  const overCtx = createMockAudioContext();
  const nanCtx = createMockAudioContext();

  assert.equal(
    await playChimeOffline(0.2, () => softCtx, { closeDelayMs: 0 }),
    true,
  );
  assert.equal(
    await playChimeOffline(1.0, () => fullCtx, { closeDelayMs: 0 }),
    true,
  );
  assert.equal(
    await playChimeOffline(2.5, () => overCtx, { closeDelayMs: 0 }),
    true,
  );
  assert.equal(
    await playChimeOffline(Number.NaN, () => nanCtx, { closeDelayMs: 0 }),
    true,
  );

  const peakOf = (ctx) =>
    ctx
      .inspect()
      .gainNodes[0].gainCalls.find((call) => call.method === "linear").value;
  assert.ok(peakOf(softCtx) < peakOf(moderateCtx));
  assert.ok(peakOf(moderateCtx) < peakOf(fullCtx));
  assert.equal(peakOf(overCtx), peakOf(fullCtx));
  assert.equal(peakOf(nanCtx), peakOf(moderateCtx));

  // Zero or negative volume short-circuits without touching AudioContext.
  let factoryCalled = 0;
  assert.equal(
    await playChimeOffline(0, () => {
      factoryCalled += 1;
      return createMockAudioContext();
    }),
    false,
  );
  assert.equal(
    await playChimeOffline(-0.5, () => {
      factoryCalled += 1;
      return createMockAudioContext();
    }),
    false,
  );
  assert.equal(factoryCalled, 0);

  // Suspended AudioContext is resumed cleanly before scheduling notes.
  const suspendedCtx = createMockAudioContext({ initialState: "suspended" });
  assert.equal(
    await playChimeOffline(0.55, () => suspendedCtx, { closeDelayMs: 0 }),
    true,
  );
  assert.equal(suspendedCtx.inspect().resumeCalls, 1);
  assert.equal(suspendedCtx.inspect().oscillators.length, CHIME_NOTES.length);

  // Closed, null, or throwing factory return false safely.
  const closedCtx = createMockAudioContext({ initialState: "closed" });
  assert.equal(await playChimeOffline(0.55, () => closedCtx), false);
  assert.equal(await playChimeOffline(0.55, () => null), false);
  assert.equal(
    await playChimeOffline(0.55, () => {
      throw new Error("audio unavailable");
    }),
    false,
  );

  // Default globalThis.AudioContext lookup works cleanly when no custom factory is passed.
  const previousAudioContext = globalThis.AudioContext;
  const createdContexts = [];
  class MockGlobalAudioContext {
    constructor() {
      const mock = createMockAudioContext({ includeClose: true });
      createdContexts.push(mock);
      return mock;
    }
  }
  try {
    globalThis.AudioContext = MockGlobalAudioContext;
    const defaultCtx = createDefaultAudioContext();
    assert.ok(defaultCtx);
    assert.equal(
      await playChimeOffline(0.55, undefined, { closeDelayMs: 0 }),
      true,
    );
    assert.equal(createdContexts.length, 2);
    assert.equal(
      createdContexts[1].inspect().oscillators.length,
      CHIME_NOTES.length,
    );
    assert.equal(createdContexts[1].inspect().closeCalls, 1);
  } finally {
    if (previousAudioContext === undefined) {
      delete globalThis.AudioContext;
    } else {
      globalThis.AudioContext = previousAudioContext;
    }
  }
});

test("Finding #7: playChimeOffline closes owned AudioContext on normal completion, rejected resume, stalled resume, and errors", async () => {
  // 1. Closes owned context on normal completion (immediate closeDelayMs: 0).
  const immediateCtx = createMockAudioContext({ includeClose: true });
  assert.equal(
    await playChimeOffline(0.55, () => immediateCtx, { closeDelayMs: 0 }),
    true,
  );
  assert.equal(immediateCtx.inspect().closeCalls, 1);
  assert.equal(immediateCtx.state, "closed");

  // 2. Closes owned context on delayed normal completion.
  const delayedCtx = createMockAudioContext({ includeClose: true });
  assert.equal(
    await playChimeOffline(0.55, () => delayedCtx, { closeDelayMs: 15 }),
    true,
  );
  assert.equal(delayedCtx.inspect().closeCalls, 0);
  await new Promise((resolve) => {
    setTimeout(resolve, 45);
  });
  assert.equal(delayedCtx.inspect().closeCalls, 1);
  assert.equal(delayedCtx.state, "closed");

  // 3. Closes owned context when resume() rejects.
  const rejectedResumeCtx = createMockAudioContext({
    initialState: "suspended",
    includeClose: true,
    resumeImpl: async () => {
      throw new Error("autoplay blocked");
    },
  });
  assert.equal(await playChimeOffline(0.55, () => rejectedResumeCtx), false);
  assert.equal(rejectedResumeCtx.inspect().resumeCalls, 1);
  assert.equal(rejectedResumeCtx.inspect().closeCalls, 1);
  assert.equal(rejectedResumeCtx.state, "closed");

  // 4. Closes owned context when resume() stalls past resumeTimeoutMs.
  const stalledResumeCtx = createMockAudioContext({
    initialState: "suspended",
    includeClose: true,
    resumeImpl: () => new Promise(() => {}),
  });
  const startedAt = Date.now();
  const stalledResult = await playChimeOffline(0.55, () => stalledResumeCtx, {
    resumeTimeoutMs: 20,
  });
  const elapsedMs = Date.now() - startedAt;
  assert.equal(stalledResult, false);
  assert.equal(stalledResumeCtx.inspect().resumeCalls, 1);
  assert.equal(stalledResumeCtx.inspect().closeCalls, 1);
  assert.equal(stalledResumeCtx.state, "closed");
  assert.ok(
    elapsedMs < 1000,
    `expected stalled resume to time out promptly (~20ms), took ${elapsedMs}ms`,
  );

  // 5. Closes owned context when synthesis throws midway.
  const failingOscCtx = createMockAudioContext({
    includeClose: true,
    throwOnCreateOscillator: true,
  });
  assert.equal(await playChimeOffline(0.55, () => failingOscCtx), false);
  assert.equal(failingOscCtx.inspect().closeCalls, 1);
  assert.equal(failingOscCtx.state, "closed");

  // 6. Does NOT close caller-owned existingContext.
  const sharedCtx = createMockAudioContext({ includeClose: true });
  assert.equal(
    await playChimeOffline(0.55, undefined, {
      existingContext: sharedCtx,
      closeDelayMs: 0,
    }),
    true,
  );
  assert.equal(sharedCtx.inspect().closeCalls, 0);
  assert.equal(sharedCtx.state, "running");
});

test("Finding #7: createChimePlayer reuses ONE AudioContext across plays, recovers on failure, and closes on dispose()", async () => {
  const created = [];
  const player = createChimePlayer(() => {
    const ctx = createMockAudioContext({ includeClose: true });
    created.push(ctx);
    return ctx;
  }, 20);

  // Lazy init: no AudioContext created before first play().
  assert.equal(created.length, 0);

  // Zero volume never creates an AudioContext.
  assert.equal(await player.play(0), false);
  assert.equal(created.length, 0);

  // Three consecutive plays reuse the exact same AudioContext.
  assert.equal(await player.play(0.4), true);
  assert.equal(await player.play(0.55), true);
  assert.equal(await player.play(0.7), true);
  assert.equal(created.length, 1);
  assert.equal(created[0].inspect().oscillators.length, CHIME_NOTES.length * 3);
  assert.equal(created[0].inspect().closeCalls, 0);

  // dispose() closes the cached context cleanly; later play() returns false without recreating.
  player.dispose();
  assert.equal(created[0].inspect().closeCalls, 1);
  assert.equal(created[0].state, "closed");
  assert.equal(await player.play(0.55), false);
  assert.equal(created.length, 1);

  // Failed/stalled context is closed and replaced on next play().
  const recoveryContexts = [];
  let attempt = 0;
  const recoveringPlayer = createChimePlayer(() => {
    attempt += 1;
    const ctx =
      attempt === 1
        ? createMockAudioContext({
            initialState: "suspended",
            includeClose: true,
            resumeImpl: () => new Promise(() => {}),
          })
        : createMockAudioContext({ includeClose: true });
    recoveryContexts.push(ctx);
    return ctx;
  }, 20);

  assert.equal(await recoveringPlayer.play(0.55), false);
  assert.equal(recoveryContexts.length, 1);
  assert.equal(recoveryContexts[0].inspect().closeCalls, 1);
  assert.equal(recoveryContexts[0].state, "closed");

  assert.equal(await recoveringPlayer.play(0.55), true);
  assert.equal(recoveryContexts.length, 2);
  assert.equal(recoveryContexts[1].inspect().closeCalls, 0);
  recoveringPlayer.dispose();
  assert.equal(recoveryContexts[1].inspect().closeCalls, 1);
  assert.equal(recoveryContexts[1].state, "closed");
});

test("per-account preferences isolate accounts, keep moderate default 0.55, and guard empty/corrupt inputs", () => {
  assert.equal(clampAlertVolume(-1), 0);
  assert.equal(clampAlertVolume(0), 0);
  assert.equal(clampAlertVolume(0.55), 0.55);
  assert.equal(clampAlertVolume(4.2), 1);
  assert.equal(clampAlertVolume(Number.NaN), DEFAULT_ALERT_VOLUME);
  assert.equal(
    clampAlertVolume(Number.POSITIVE_INFINITY),
    DEFAULT_ALERT_VOLUME,
  );

  const keyA = alertPreferencesStorageKey("acct-a");
  const keyB = alertPreferencesStorageKey("acct-b");
  assert.notEqual(keyA, keyB);
  assert.ok(keyA.startsWith(ALERT_PREFERENCES_STORAGE_PREFIX));
  assert.ok(keyB.startsWith(ALERT_PREFERENCES_STORAGE_PREFIX));
  assert.equal(alertPreferencesStorageKey("  acct-a  "), keyA);
  assert.equal(alertPreferencesStorageKey(""), "");
  assert.equal(alertPreferencesStorageKey("   "), "");

  // Distinct per-account persistence without cross-account leakage.
  const storage = createMemoryStorage();
  assert.deepEqual(
    loadAlertPreferences("acct-a", storage),
    DEFAULT_ALERT_PREFERENCES,
  );
  assert.deepEqual(
    loadAlertPreferences("acct-b", storage),
    DEFAULT_ALERT_PREFERENCES,
  );

  const savedA = saveAlertPreferences(
    "acct-a",
    { soundEnabled: false, toastEnabled: true, volume: 0.25 },
    storage,
  );
  assert.deepEqual(savedA, {
    soundEnabled: false,
    toastEnabled: true,
    volume: 0.25,
  });
  assert.deepEqual(loadAlertPreferences("acct-a", storage), savedA);
  assert.deepEqual(
    loadAlertPreferences("acct-b", storage),
    DEFAULT_ALERT_PREFERENCES,
  );

  const savedB = saveAlertPreferences(
    "acct-b",
    { soundEnabled: true, toastEnabled: false, volume: 0.8 },
    storage,
  );
  assert.deepEqual(loadAlertPreferences("acct-b", storage), savedB);
  assert.deepEqual(loadAlertPreferences("acct-a", storage), savedA);

  // External storage changes are observed immediately (no shared cache).
  storage.setItem(
    keyA,
    JSON.stringify({ soundEnabled: true, toastEnabled: true, volume: 0.45 }),
  );
  assert.deepEqual(loadAlertPreferences("acct-a", storage), {
    soundEnabled: true,
    toastEnabled: true,
    volume: 0.45,
  });

  // Blank accountId never writes to any shared key.
  const emptyAccountStorage = createMemoryStorage();
  const normalizedEmpty = saveAlertPreferences(
    "   ",
    { soundEnabled: false, toastEnabled: false, volume: 0.9 },
    emptyAccountStorage,
  );
  assert.deepEqual(normalizedEmpty, {
    soundEnabled: false,
    toastEnabled: false,
    volume: 0.9,
  });
  assert.equal(emptyAccountStorage.writeCount(), 0);
  assert.deepEqual(emptyAccountStorage.dump(), {});
  assert.deepEqual(
    loadAlertPreferences("", emptyAccountStorage),
    DEFAULT_ALERT_PREFERENCES,
  );

  // Corrupt JSON and invalid shapes fall back cleanly.
  for (const corruptRaw of [
    "{broken-json",
    "null",
    "42",
    '"hello"',
    "true",
    "[]",
  ]) {
    const corruptStorage = createMemoryStorage({ [keyA]: corruptRaw });
    assert.deepEqual(
      loadAlertPreferences("acct-a", corruptStorage),
      DEFAULT_ALERT_PREFERENCES,
      `expected defaults for corrupt raw=${corruptRaw}`,
    );
  }

  assert.deepEqual(
    normalizeAlertPreferences({
      soundEnabled: false,
      toastEnabled: "invalid",
      volume: 5,
    }),
    { soundEnabled: false, toastEnabled: true, volume: 1 },
  );
  assert.deepEqual(
    normalizeAlertPreferences({
      soundEnabled: "nope",
      toastEnabled: false,
      volume: -0.3,
    }),
    { soundEnabled: true, toastEnabled: false, volume: 0 },
  );
  assert.deepEqual(normalizeAlertPreferences({ volume: "loud" }), {
    soundEnabled: true,
    toastEnabled: true,
    volume: DEFAULT_ALERT_VOLUME,
  });

  // Throwing storage never throws.
  const blockedStorage = {
    getItem() {
      throw new Error("SecurityError");
    },
    setItem() {
      throw new Error("QuotaExceededError");
    },
  };
  assert.deepEqual(
    loadAlertPreferences("acct-a", blockedStorage),
    DEFAULT_ALERT_PREFERENCES,
  );
  assert.deepEqual(
    saveAlertPreferences(
      "acct-a",
      { soundEnabled: false, toastEnabled: true, volume: 0.4 },
      blockedStorage,
    ),
    { soundEnabled: false, toastEnabled: true, volume: 0.4 },
  );
});

test("SSR ToastStack (Finding #12 & #11): empty, 1-item, and 2+-item renders separate live region from interactive cards", () => {
  assert.equal(formatToastAnnouncement(null), "");
  assert.equal(
    formatToastAnnouncement({
      id: "a1",
      title: "Hồ sơ mới",
      senderName: "Minh Anh",
    }),
    "Tin mới từ Minh Anh: Hồ sơ mới",
  );
  assert.equal(
    formatToastAnnouncement({
      id: "a2",
      title: "   ",
      senderName: "Minh Anh",
    }),
    "Tin mới từ Minh Anh",
  );
  assert.equal(
    formatToastAnnouncement({
      id: "a3",
      title: "Cập nhật hệ thống",
    }),
    "Thông báo mới: Cập nhật hệ thống",
  );
  assert.equal(
    formatToastAnnouncement({
      id: "a4",
      title: "   ",
    }),
    "Thông báo mới",
  );

  // 1. Empty items={[]} -> strictly ONE .cv-toast-live-region with role="status" aria-live="polite",
  // and NO <section> landmark, so an empty stack mounted at the shell root adds no landmark to every screen.
  const emptyHtml = renderToStaticMarkup(
    React.createElement(ToastStack, {
      items: [],
      onDismiss: () => {},
      onDismissAll: () => {},
    }),
  );
  const emptyParts = splitToastStackMarkup(emptyHtml);
  assert.equal((emptyHtml.match(/\baria-live=/gu) ?? []).length, 1);
  assert.equal((emptyHtml.match(/\brole="status"/gu) ?? []).length, 1);
  assert.equal((emptyHtml.match(/\brole="alert"/gu) ?? []).length, 0);
  assert.match(emptyParts.liveAttrs, /class="cv-toast-live-region"/u);
  assert.match(emptyParts.liveAttrs, /role="status"/u);
  assert.match(emptyParts.liveAttrs, /aria-live="polite"/u);
  assert.match(emptyParts.liveAttrs, /aria-atomic="true"/u);
  assert.equal(/\baria-label=/u.test(emptyParts.liveAttrs), false);
  assert.equal(emptyParts.liveInnerHtml, "");
  assert.equal(emptyParts.stackAttrs, null);
  assert.equal(/<section\b/u.test(emptyHtml), false);
  assert.equal(/\baria-label=/u.test(emptyHtml), false);
  assert.equal(/<article\b/u.test(emptyHtml), false);
  assert.equal(emptyHtml.includes("Đóng tất cả"), false);

  // 2. 1 item -> live region has ONLY concise plain text (ZERO <button>), card stack has <article> with ZERO aria-live/role, no "Đóng tất cả".
  const singleItem = {
    id: "toast-1",
    threadId: "thread-1",
    title: "Yêu cầu hỗ trợ mới",
    senderName: "Nguyễn Lan",
    preview: "Em đã gửi bản CV mới nhất rồi ạ.",
    tone: "info",
    actionLabel: "Mở hội thoại",
    hasAction: true,
  };
  const singleHtml = renderToStaticMarkup(
    React.createElement(ToastStack, {
      items: [singleItem],
      onDismiss: () => {},
      onDismissAll: () => {},
      onOpen: () => {},
    }),
  );
  const singleParts = splitToastStackMarkup(singleHtml);
  assert.equal((singleHtml.match(/\baria-live=/gu) ?? []).length, 1);
  assert.equal((singleHtml.match(/\brole="status"/gu) ?? []).length, 1);
  assert.equal((singleHtml.match(/\brole="alert"/gu) ?? []).length, 0);
  assert.equal(
    singleParts.liveText,
    "Tin mới từ Nguyễn Lan: Yêu cầu hỗ trợ mới",
  );
  assert.equal(
    singleParts.liveInnerHtml,
    "<span>Tin mới từ Nguyễn Lan: Yêu cầu hỗ trợ mới</span>",
  );
  assert.equal(/<button\b/iu.test(singleParts.liveInnerHtml), false);
  assert.equal(/<a\b/iu.test(singleParts.liveInnerHtml), false);
  assert.match(singleParts.stackAttrs, /class="cv-toast-stack"/u);
  assert.match(
    singleParts.stackAttrs,
    /aria-label="Thông báo trong ứng dụng"/u,
  );
  assert.equal(/\bdata-empty=/u.test(singleParts.stackAttrs), false);
  assert.equal(/\baria-live=/u.test(singleParts.stackAttrs), false);
  assert.equal(/\brole=/u.test(singleParts.stackAttrs), false);
  assert.equal(
    (singleParts.stackInnerHtml.match(/<article\b/gu) ?? []).length,
    1,
  );
  assert.equal(/\baria-live=/u.test(singleParts.stackInnerHtml), false);
  assert.equal(
    /\brole="(status|alert)"/u.test(singleParts.stackInnerHtml),
    false,
  );
  assert.match(singleParts.stackInnerHtml, /data-toast-id="toast-1"/u);
  assert.match(singleParts.stackInnerHtml, /data-tone="info"/u);
  assert.match(
    singleParts.stackInnerHtml,
    /<button type="button" class="cv-toast-dismiss" aria-label="Đóng thông báo">/u,
  );
  assert.match(
    singleParts.stackInnerHtml,
    /<button type="button" class="cv-toast-action">Mở hội thoại<\/button>/u,
  );
  assert.equal(singleParts.stackInnerHtml.includes("Đóng tất cả"), false);

  // Info-only single item without onOpen omits action button cleanly.
  const infoOnlyHtml = renderToStaticMarkup(
    React.createElement(ToastStack, {
      items: [{ id: "toast-info", title: "Đã đồng bộ dữ liệu" }],
      onDismiss: () => {},
    }),
  );
  assert.equal(infoOnlyHtml.includes("cv-toast-action"), false);
  assert.equal(
    splitToastStackMarkup(infoOnlyHtml).liveText,
    "Thông báo mới: Đã đồng bộ dữ liệu",
  );

  // onOpen set but the item has no action (hasAction absent or false) -> no "Xem ngay" button.
  const noActionHtml = renderToStaticMarkup(
    React.createElement(ToastStack, {
      items: [
        { id: "toast-plain", title: "Đã lưu bản nháp" },
        { id: "toast-off", title: "Đã gửi", hasAction: false },
      ],
      onDismiss: () => {},
      onOpen: () => {},
    }),
  );
  assert.equal(noActionHtml.includes("cv-toast-action"), false);
  assert.equal(noActionHtml.includes("Xem ngay"), false);

  // 3. 2+ items -> renders visible "Đóng tất cả" button, accessible labels on every button, strictly ONE live region separate from cards.
  const twoItems = [
    singleItem,
    {
      id: "toast-2",
      threadId: "thread-2",
      title: "Hồ sơ cần phản hồi gấp",
      senderName: "Trần Hùng",
      preview: "Khách hàng hẹn phỏng vấn lúc 15:00.",
      tone: "warning",
      hasAction: true,
    },
    {
      id: "toast-3",
      threadId: "thread-3",
      title: "Đã đồng bộ dữ liệu",
      tone: "info",
    },
  ];
  const multiHtml = renderToStaticMarkup(
    React.createElement(ToastStack, {
      items: twoItems,
      onDismiss: () => {},
      onDismissAll: () => {},
      onOpen: () => {},
    }),
  );
  const multiParts = splitToastStackMarkup(multiHtml);
  assert.equal((multiHtml.match(/\baria-live=/gu) ?? []).length, 1);
  assert.equal((multiHtml.match(/\brole="status"/gu) ?? []).length, 1);
  assert.equal((multiHtml.match(/\brole="alert"/gu) ?? []).length, 0);
  assert.equal(multiParts.liveText, "Thông báo mới: Đã đồng bộ dữ liệu");
  assert.equal(/<button\b/iu.test(multiParts.liveInnerHtml), false);
  assert.equal(
    (multiParts.stackInnerHtml.match(/<article\b/gu) ?? []).length,
    3,
  );
  assert.equal(/\baria-live=/u.test(multiParts.stackInnerHtml), false);
  assert.equal(
    /\brole="(status|alert)"/u.test(multiParts.stackInnerHtml),
    false,
  );
  assert.match(
    multiParts.stackInnerHtml,
    /<button type="button" class="cv-toast-dismiss-all" title="Đóng tất cả thông báo \(Shift\+Esc\)">Đóng tất cả<\/button>/u,
  );
  assert.equal(
    (
      multiParts.stackInnerHtml.match(
        /<button type="button" class="cv-toast-dismiss" aria-label="Đóng thông báo">/gu,
      ) ?? []
    ).length,
    3,
  );
  // Only the two items with hasAction: true get an action button; the unlabelled one says "Xem ngay".
  assert.equal(
    (
      multiParts.stackInnerHtml.match(
        /<button type="button" class="cv-toast-action">/gu,
      ) ?? []
    ).length,
    2,
  );
  assert.equal(
    (multiParts.stackInnerHtml.match(/>Xem ngay<\/button>/gu) ?? []).length,
    1,
  );
  const thirdCard = multiParts.stackInnerHtml.slice(
    multiParts.stackInnerHtml.indexOf('data-toast-id="toast-3"'),
  );
  assert.equal(thirdCard.includes("cv-toast-action"), false);

  // Without onDismissAll callback, "Đóng tất cả" is not rendered even for 2+ items.
  const multiWithoutDismissAllHtml = renderToStaticMarkup(
    React.createElement(ToastStack, {
      items: twoItems,
      onDismiss: () => {},
    }),
  );
  assert.equal(multiWithoutDismissAllHtml.includes("Đóng tất cả"), false);
});

test("SSR useMessageNotifications initializes per-account preferences cleanly", () => {
  const storage = createMemoryStorage({
    [alertPreferencesStorageKey("acct-ssr")]: JSON.stringify({
      soundEnabled: false,
      toastEnabled: true,
      volume: 0.35,
    }),
  });
  let snapshot = null;
  function Probe() {
    snapshot = useMessageNotifications({
      accountId: "acct-ssr",
      storage,
    });
    return React.createElement("div", null, String(snapshot.toasts.length));
  }

  const markup = renderToStaticMarkup(React.createElement(Probe));
  assert.equal(markup, "<div>0</div>");
  assert.ok(snapshot);
  assert.deepEqual(snapshot.preferences, {
    soundEnabled: false,
    toastEnabled: true,
    volume: 0.35,
  });
  assert.deepEqual(snapshot.toasts, []);
  assert.equal(typeof snapshot.notifyIncoming, "function");
  assert.equal(typeof snapshot.dismissToast, "function");
  assert.equal(typeof snapshot.dismissAllToasts, "function");
  assert.equal(typeof snapshot.pauseToast, "function");
  assert.equal(typeof snapshot.resumeToast, "function");
  assert.equal(typeof snapshot.testChime, "function");
});

test("Findings #2 & #11: handleToastKeyDown scopes Escape to focused toast, supports Shift+Escape, and yields to modals & IME", () => {
  const dismissed = [];
  let dismissAllCalls = 0;

  // Plain Escape on focused toast "t1" dismisses "t1" (NOT newest "t2") and stops propagation.
  const escEvent = createKeyEvent({ key: "Escape", shiftKey: false });
  const outcomeOne = handleToastKeyDown(escEvent, {
    itemId: "t1",
    hasOpenModalDialog: false,
    onDismiss: (id) => {
      dismissed.push(id);
    },
    onDismissAll: () => {
      dismissAllCalls += 1;
    },
  });
  assert.equal(outcomeOne, "dismiss-one");
  assert.deepEqual(dismissed, ["t1"]);
  assert.equal(dismissAllCalls, 0);
  assert.deepEqual(escEvent.counts(), {
    preventDefaultCalls: 1,
    stopPropagationCalls: 1,
  });

  // Shift+Escape invokes onDismissAll (from card or stack container).
  const shiftEscFromCard = createKeyEvent({ key: "Escape", shiftKey: true });
  assert.equal(
    handleToastKeyDown(shiftEscFromCard, {
      itemId: "t1",
      hasOpenModalDialog: false,
      onDismiss: (id) => {
        dismissed.push(id);
      },
      onDismissAll: () => {
        dismissAllCalls += 1;
      },
    }),
    "dismiss-all",
  );
  assert.equal(dismissAllCalls, 1);
  assert.deepEqual(dismissed, ["t1"]);
  assert.deepEqual(shiftEscFromCard.counts(), {
    preventDefaultCalls: 1,
    stopPropagationCalls: 1,
  });

  const shiftEscFromStack = createKeyEvent({ key: "Escape", shiftKey: true });
  assert.equal(
    handleToastKeyDown(shiftEscFromStack, {
      itemId: null,
      hasOpenModalDialog: false,
      onDismiss: (id) => {
        dismissed.push(id);
      },
      onDismissAll: () => {
        dismissAllCalls += 1;
      },
    }),
    "dismiss-all",
  );
  assert.equal(dismissAllCalls, 2);

  // When a modal <dialog open> is present: returns "ignored", NEVER calls preventDefault or dismisses!
  for (const shiftKey of [false, true]) {
    const modalEscEvent = createKeyEvent({ key: "Escape", shiftKey });
    const outcome = handleToastKeyDown(modalEscEvent, {
      itemId: "t1",
      hasOpenModalDialog: true,
      onDismiss: (id) => {
        dismissed.push(id);
      },
      onDismissAll: () => {
        dismissAllCalls += 1;
      },
    });
    assert.equal(outcome, "ignored");
    assert.deepEqual(modalEscEvent.counts(), {
      preventDefaultCalls: 0,
      stopPropagationCalls: 0,
    });
  }
  assert.deepEqual(dismissed, ["t1"]);
  assert.equal(dismissAllCalls, 2);

  // During IME composition (isComposing: true): returns "ignored", NEVER calls preventDefault or dismisses.
  const imeEvent = createKeyEvent({ key: "Escape", isComposing: true });
  assert.equal(
    handleToastKeyDown(imeEvent, {
      itemId: "t1",
      hasOpenModalDialog: false,
      onDismiss: (id) => {
        dismissed.push(id);
      },
      onDismissAll: () => {
        dismissAllCalls += 1;
      },
    }),
    "ignored",
  );
  assert.deepEqual(imeEvent.counts(), {
    preventDefaultCalls: 0,
    stopPropagationCalls: 0,
  });

  // Non-Escape keys and plain Escape with itemId: null are ignored without calling preventDefault.
  const enterEvent = createKeyEvent({ key: "Enter" });
  assert.equal(
    handleToastKeyDown(enterEvent, {
      itemId: "t1",
      hasOpenModalDialog: false,
      onDismiss: (id) => {
        dismissed.push(id);
      },
      onDismissAll: () => {
        dismissAllCalls += 1;
      },
    }),
    "ignored",
  );
  assert.deepEqual(enterEvent.counts(), {
    preventDefaultCalls: 0,
    stopPropagationCalls: 0,
  });

  const containerPlainEsc = createKeyEvent({ key: "Escape", shiftKey: false });
  assert.equal(
    handleToastKeyDown(containerPlainEsc, {
      itemId: null,
      hasOpenModalDialog: false,
      onDismiss: (id) => {
        dismissed.push(id);
      },
      onDismissAll: () => {
        dismissAllCalls += 1;
      },
    }),
    "ignored",
  );
  assert.deepEqual(containerPlainEsc.counts(), {
    preventDefaultCalls: 0,
    stopPropagationCalls: 0,
  });
});

test("Finding #3: resolveNextToastFocusTarget selects next/previous toast or null to restore outside focus", () => {
  const t1 = { id: "t1", title: "Toast 1" };
  const t2 = { id: "t2", title: "Toast 2" };
  const t3 = { id: "t3", title: "Toast 3" };

  // Closed by its own button or Escape: one toast leaves.
  assert.equal(resolveNextToastFocusTarget([t1, t2, t3], [t2, t3], "t1"), "t2");
  assert.equal(resolveNextToastFocusTarget([t1, t2, t3], [t1, t3], "t2"), "t3");
  assert.equal(resolveNextToastFocusTarget([t1, t2], [t1], "t2"), "t1");
  assert.equal(resolveNextToastFocusTarget([t1], [], "t1"), null);
  assert.equal(
    resolveNextToastFocusTarget([t1, t2], [t1, t2], "missing"),
    null,
  );

  // Removed by the hook: the focused toast was evicted by a newer one.
  const t4 = { id: "t4", title: "Toast 4" };
  assert.equal(
    resolveNextToastFocusTarget([t1, t2, t3], [t2, t3, t4], "t1"),
    "t2",
  );
  // Removed by the hook together with its neighbours (dismiss_thread): skip
  // toasts that also left and land on one still shown.
  assert.equal(resolveNextToastFocusTarget([t1, t2, t3], [t1], "t2"), "t1");
  assert.equal(resolveNextToastFocusTarget([t1, t2, t3], [t3], "t1"), "t3");
  // "Đóng tất cả": nothing left, so focus goes back outside.
  assert.equal(resolveNextToastFocusTarget([t1, t2, t3], [], "t2"), null);
});

test("live region announces only toasts that just arrived, never an older one after a close", () => {
  const a = { id: "a", title: "A" };
  const b = { id: "b", title: "B" };
  const c = { id: "c", title: "C" };
  const d = { id: "d", title: "D" };

  assert.equal(findNewestAddedToast([], [a]), a);
  assert.equal(findNewestAddedToast([a], [a, b]), b);
  // The newest toast is closed: the older one left on screen is NOT announced again.
  assert.equal(findNewestAddedToast([a, b], [a]), null);
  assert.equal(findNewestAddedToast([a, b, c], [a, c]), null);
  assert.equal(findNewestAddedToast([a], []), null);
  // A new toast evicts the oldest: the new one is announced.
  assert.equal(findNewestAddedToast([a, b, c], [b, c, d]), d);
  // Several arrive in one update: the newest is announced.
  assert.equal(findNewestAddedToast([a], [a, b, c]), c);
  // Same list or reordered list: nothing new.
  assert.equal(findNewestAddedToast([a, b], [a, b]), null);
  assert.equal(findNewestAddedToast([a, b], [b, a]), null);

  // What the live region keeps: the new toast, else the current text while its
  // toast is still shown, else nothing (a closed toast's text does not linger).
  assert.equal(resolveAnnouncedToast([a], [a, b], a), b);
  assert.equal(resolveAnnouncedToast([a, b], [a, b], b), b);
  assert.equal(resolveAnnouncedToast([a, b, c], [a, c], c), c);
  assert.equal(resolveAnnouncedToast([a, b], [a], b), null);
  assert.equal(resolveAnnouncedToast([a, b, c], [b, c, d], c), d);
  assert.equal(resolveAnnouncedToast([a], [], a), null);
  assert.equal(resolveAnnouncedToast([], [], null), null);
});

test("hook toast controller: info toasts auto-dismiss on the clock, hover/focus pause keeps the remaining time, actionable toasts stay", () => {
  const clock = createFakeClock(1_000);
  const { controller, changes, ids } = createRecordingController(clock);

  controller.enqueue({ id: "info", title: "Đã đồng bộ" }, TOAST_TIMING);
  controller.enqueue(
    { id: "act", title: "Tin mới", hasAction: true },
    TOAST_TIMING,
  );
  assert.deepEqual(ids(), ["info", "act"]);
  assert.deepEqual(controller.pendingTimerIds(), ["info"]);

  clock.advance(5_999);
  assert.deepEqual(ids(), ["info", "act"]);
  clock.advance(1);
  assert.deepEqual(ids(), ["act"]);
  assert.deepEqual(changes.at(-1), ["act"]);
  assert.deepEqual(controller.pendingTimerIds(), []);

  // Pause after 2 s, wait a long time, resume: it closes after the 4 s left.
  controller.enqueue({ id: "hover", title: "Thông báo" }, TOAST_TIMING);
  clock.advance(2_000);
  controller.pause("hover");
  assert.deepEqual(controller.pendingTimerIds(), []);
  assert.equal(clock.pendingCount(), 0);
  clock.advance(60_000);
  assert.deepEqual(ids(), ["act", "hover"]);
  controller.pause("hover");
  controller.resume("hover");
  clock.advance(3_999);
  assert.deepEqual(ids(), ["act", "hover"]);
  clock.advance(1);
  assert.deepEqual(ids(), ["act"]);

  // A pause that ends almost at the deadline still leaves the 250 ms floor.
  controller.enqueue({ id: "late", title: "Muộn" }, TOAST_TIMING);
  clock.advance(5_990);
  controller.pause("late");
  controller.resume("late");
  clock.advance(249);
  assert.deepEqual(ids(), ["act", "late"]);
  clock.advance(1);
  assert.deepEqual(ids(), ["act"]);

  // Pausing or resuming a closed or unknown toast does nothing and starts no timer.
  controller.dismiss("act");
  controller.resume("act");
  controller.pause("missing");
  controller.resume("missing");
  assert.deepEqual(ids(), []);
  assert.equal(clock.pendingCount(), 0);

  // Closing a toast that is not shown does not report a change.
  const changeCount = changes.length;
  controller.dismiss("missing");
  assert.equal(changes.length, changeCount);
});

test("hook toast controller: eviction and 'Đóng tất cả' clear every pending timer, paused ones included", () => {
  const clock = createFakeClock();
  const { controller, changes, ids } = createRecordingController(clock);

  for (const id of ["t1", "t2", "t3"]) {
    controller.enqueue({ id, title: id }, TOAST_TIMING);
    clock.advance(100);
  }
  controller.enqueue({ id: "t4", title: "t4" }, TOAST_TIMING);
  assert.deepEqual(ids(), ["t2", "t3", "t4"]);
  assert.deepEqual(controller.pendingTimerIds(), ["t2", "t3", "t4"]);
  assert.equal(clock.pendingCount(), 3, "the evicted toast's timer is gone");

  // Re-sending the same id restarts its timer instead of adding a second one.
  controller.enqueue({ id: "t4", title: "t4 again" }, TOAST_TIMING);
  assert.equal(clock.pendingCount(), 3);

  controller.pause("t3");
  controller.dismissAll();
  assert.deepEqual(ids(), []);
  assert.deepEqual(changes.at(-1), []);
  assert.deepEqual(controller.pendingTimerIds(), []);
  assert.equal(clock.pendingCount(), 0);

  // Nothing fires later, and the paused toast cannot come back to life.
  const changeCount = changes.length;
  controller.resume("t3");
  clock.advance(60_000);
  assert.equal(clock.pendingCount(), 0);
  assert.equal(changes.length, changeCount);
});

test("hook effects: routeIncomingAlert queues and chimes as the hook does, opening the thread dismisses its toasts, resetForAccount starts the new account clean", () => {
  // The active-thread effect only fires when the person can see that thread.
  assert.equal(
    activeThreadToDismiss({
      isWindowFocused: true,
      isSupportScreenOpen: true,
      activeThreadId: " th-a ",
    }),
    "th-a",
  );
  for (const view of [
    {
      isWindowFocused: false,
      isSupportScreenOpen: true,
      activeThreadId: "th-a",
    },
    {
      isWindowFocused: true,
      isSupportScreenOpen: false,
      activeThreadId: "th-a",
    },
    { isWindowFocused: true, isSupportScreenOpen: true, activeThreadId: null },
    { isWindowFocused: true, isSupportScreenOpen: true, activeThreadId: "  " },
  ]) {
    assert.equal(activeThreadToDismiss(view), null);
  }

  // toastItemFromMessage: an action comes from an explicit hasAction or a label.
  const labelled = toastItemFromMessage({
    id: "m1",
    threadId: "th-a",
    title: "Tin mới",
    senderName: "Lan",
    actionLabel: "Mở hội thoại",
  });
  assert.equal(labelled.hasAction, true);
  assert.equal(Object.isFrozen(labelled), true);
  assert.equal(
    toastItemFromMessage({ id: "m2", threadId: "th-b", title: "Tin" })
      .hasAction,
    false,
  );
  assert.equal(
    toastItemFromMessage({
      id: "m3",
      threadId: "th-b",
      title: "Tin",
      actionLabel: "Mở",
      hasAction: false,
    }).hasAction,
    false,
  );
  assert.equal(
    toastItemFromMessage({
      id: "m4",
      threadId: "th-b",
      title: "Tin",
      actionLabel: "  ",
    }).hasAction,
    false,
  );

  // The notify path is the hook's own routeIncomingAlert: it decides, queues the
  // toast with the timing it is given, and tells the hook whether to chime.
  const clock = createFakeClock(50_000);
  const { controller, changes, ids } = createRecordingController(clock);
  const timing = Object.freeze({
    maxToasts: 3,
    autoDismissMs: 2_000,
    autoDismissActionableMs: null,
  });
  const watchingA = Object.freeze({
    preferences: DEFAULT_ALERT_PREFERENCES,
    activeThreadId: "th-a",
    isWindowFocused: true,
    isSupportScreenOpen: true,
    nowMs: clock.now(),
  });
  const evaluator = createAlertEvaluatorState();

  const onOpenThread = routeIncomingAlert(
    { id: "a1", threadId: "th-a", title: "A" },
    watchingA,
    evaluator,
    controller,
    timing,
  );
  assert.equal(onOpenThread.reason, "active_thread");
  assert.equal(onOpenThread.playSound, false);
  assert.deepEqual(ids(), []);
  assert.equal(changes.length, 0);

  const b1Message = {
    id: "b1",
    threadId: "th-b",
    title: "B",
    senderName: "Lan",
    hasAction: true,
  };
  const first = routeIncomingAlert(
    b1Message,
    watchingA,
    evaluator,
    controller,
    timing,
  );
  assert.equal(first.playSound, true, "the hook chimes for the first message");
  assert.equal(first.showToast, true);
  assert.deepEqual(controller.getToasts(), [toastItemFromMessage(b1Message)]);
  assert.deepEqual(controller.pendingTimerIds(), [], "actionable toasts stay");

  // A second message inside the cooldown still shows a toast but does not chime.
  const throttled = routeIncomingAlert(
    { id: "c1", threadId: "th-c", title: "C" },
    watchingA,
    evaluator,
    controller,
    timing,
  );
  assert.equal(throttled.playSound, false);
  assert.equal(throttled.soundThrottled, true);
  assert.equal(throttled.showToast, true);

  // The same message again is dropped; the message's own nowMs beats the context's.
  assert.equal(
    routeIncomingAlert(b1Message, watchingA, evaluator, controller, timing)
      .reason,
    "duplicate",
  );
  const later = routeIncomingAlert(
    { id: "b2", threadId: "th-b", title: "B2", nowMs: 50_000 + 1_500 },
    watchingA,
    evaluator,
    controller,
    timing,
  );
  assert.equal(later.playSound, true);
  assert.deepEqual(ids(), ["b1", "c1", "b2"]);
  assert.deepEqual(controller.pendingTimerIds(), ["c1", "b2"]);

  // Own messages and a toast switched off in preferences queue nothing.
  assert.equal(
    routeIncomingAlert(
      { id: "o1", threadId: "th-c", title: "Tôi", isOwnMessage: true },
      watchingA,
      evaluator,
      controller,
      timing,
    ).reason,
    "own_message",
  );
  const soundOnly = routeIncomingAlert(
    { id: "s1", threadId: "th-c", title: "S" },
    {
      ...watchingA,
      preferences: { soundEnabled: true, toastEnabled: false, volume: 0.5 },
      nowMs: 60_000,
    },
    evaluator,
    controller,
    timing,
  );
  assert.equal(soundOnly.playSound, true);
  assert.equal(soundOnly.showToast, false);
  assert.deepEqual(ids(), ["b1", "c1", "b2"]);

  // The person opens thread B: its toasts go, timers too; C stays.
  const threadId = activeThreadToDismiss({
    isWindowFocused: true,
    isSupportScreenOpen: true,
    activeThreadId: "th-b",
  });
  controller.dismissThread(threadId);
  assert.deepEqual(ids(), ["c1"]);
  assert.deepEqual(controller.pendingTimerIds(), ["c1"]);
  assert.equal(clock.pendingCount(), 1);

  // Running the effect again with no toast for that thread reports no change.
  const changeCount = changes.length;
  controller.dismissThread("th-b");
  assert.equal(changes.length, changeCount);

  // C closes on the timing passed in (2 s here), not the 6 s default.
  clock.advance(1_999);
  assert.deepEqual(ids(), ["c1"]);
  clock.advance(1);
  assert.deepEqual(ids(), []);

  // Switching account: resetForAccount empties the stack and its timers, loads
  // that account's saved preferences and hands back a fresh evaluator.
  routeIncomingAlert(
    { id: "x1", threadId: "th-x", title: "X" },
    { ...watchingA, nowMs: clock.now() },
    evaluator,
    controller,
    timing,
  );
  assert.deepEqual(ids(), ["x1"]);
  const storage = createMemoryStorage({
    [alertPreferencesStorageKey("acc-2")]: JSON.stringify({
      soundEnabled: false,
      toastEnabled: true,
      volume: 0.2,
    }),
  });
  const account2 = resetForAccount("acc-2", storage, controller);
  assert.deepEqual(ids(), []);
  assert.equal(clock.pendingCount(), 0);
  assert.deepEqual(account2.preferences, {
    soundEnabled: false,
    toastEnabled: true,
    volume: 0.2,
  });
  assert.notEqual(account2.evaluatorState, evaluator);
  assert.equal(account2.evaluatorState.seenMessageIds.size, 0);
  assert.equal(account2.evaluatorState.lastAlertAtMs, null);

  // A message the previous account already saw alerts again, with this
  // account's preferences (sound off here).
  const underAccount2 = routeIncomingAlert(
    b1Message,
    {
      ...watchingA,
      preferences: account2.preferences,
      nowMs: clock.now(),
    },
    account2.evaluatorState,
    controller,
    timing,
  );
  assert.equal(underAccount2.reason, "alert");
  assert.equal(underAccount2.playSound, false);
  assert.deepEqual(ids(), ["b1"]);

  // An account with nothing saved gets the defaults; resetting an empty stack is silent.
  const account3 = resetForAccount("acc-3", storage, controller);
  assert.deepEqual(account3.preferences, DEFAULT_ALERT_PREFERENCES);
  assert.deepEqual(ids(), []);
  const afterReset = changes.length;
  resetForAccount("acc-3", storage, controller);
  assert.equal(changes.length, afterReset);

  // Unmount (dispose) stops timers but leaves the list for React to drop.
  controller.enqueue({ id: "x", title: "x" }, TOAST_TIMING);
  controller.dispose();
  assert.equal(clock.pendingCount(), 0);
  clock.advance(60_000);
  assert.deepEqual(ids(), ["x"]);
});

test("Finding #8: toastQueueReducer returns bounded next state and exact evictedIds purely", () => {
  const t1 = { id: "t1", threadId: "th-a", title: "One" };
  const t2 = { id: "t2", threadId: "th-b", title: "Two" };
  const t3 = { id: "t3", threadId: "th-a", title: "Three" };
  const t4 = { id: "t4", threadId: "th-c", title: "Four" };

  const initial = Object.freeze([t1, t2, t3]);

  // Enqueueing beyond maxToasts=3 evicts oldest ("t1") without mutating initial.
  const overflow = toastQueueReducer(initial, {
    type: "enqueue",
    item: t4,
    maxToasts: 3,
  });
  assert.deepEqual(
    overflow.next.map((item) => item.id),
    ["t2", "t3", "t4"],
  );
  assert.deepEqual(overflow.evictedIds, ["t1"]);
  assert.deepEqual(
    initial.map((item) => item.id),
    ["t1", "t2", "t3"],
  );

  // Enqueueing with smaller maxToasts=2 evicts multiple oldest IDs accurately.
  const tighter = toastQueueReducer(initial, {
    type: "enqueue",
    item: t4,
    maxToasts: 2,
  });
  assert.deepEqual(
    tighter.next.map((item) => item.id),
    ["t3", "t4"],
  );
  assert.deepEqual(tighter.evictedIds, ["t1", "t2"]);

  // Re-enqueueing an existing ID updates position without duplicating it.
  const deduped = toastQueueReducer([t1, t2], {
    type: "enqueue",
    item: { ...t1, title: "One updated" },
    maxToasts: 3,
  });
  assert.deepEqual(
    deduped.next.map((item) => item.id),
    ["t2", "t1"],
  );
  assert.equal(deduped.next[1].title, "One updated");
  assert.deepEqual(deduped.evictedIds, []);

  // dismiss returns exact removed ID.
  const dismissed = toastQueueReducer(initial, { type: "dismiss", id: "t2" });
  assert.deepEqual(
    dismissed.next.map((item) => item.id),
    ["t1", "t3"],
  );
  assert.deepEqual(dismissed.evictedIds, ["t2"]);

  const dismissMissing = toastQueueReducer(initial, {
    type: "dismiss",
    id: "unknown",
  });
  assert.deepEqual(
    dismissMissing.next.map((item) => item.id),
    ["t1", "t2", "t3"],
  );
  assert.deepEqual(dismissMissing.evictedIds, []);

  // dismiss_all clears queue and returns all removed IDs.
  const cleared = toastQueueReducer(initial, { type: "dismiss_all" });
  assert.deepEqual(cleared.next, []);
  assert.deepEqual(cleared.evictedIds, ["t1", "t2", "t3"]);

  // dismiss_thread removes only matching thread toasts.
  const byThread = toastQueueReducer(initial, {
    type: "dismiss_thread",
    threadId: "th-a",
  });
  assert.deepEqual(
    byThread.next.map((item) => item.id),
    ["t2"],
  );
  assert.deepEqual(byThread.evictedIds, ["t1", "t3"]);
});

test("Finding #13 (WCAG 2.2.1): shouldAutoDismissToast keeps actionable toasts persistent and auto-dismisses info toasts", () => {
  // Actionable toast via onOpen or hasAction: true never auto-dismisses by default.
  assert.equal(
    shouldAutoDismissToast({ onOpen: () => {} }, DEFAULT_TOAST_AUTO_DISMISS_MS),
    null,
  );
  assert.equal(
    shouldAutoDismissToast({ hasAction: true }, DEFAULT_TOAST_AUTO_DISMISS_MS),
    null,
  );
  assert.equal(
    shouldAutoDismissToast(
      { hasAction: true, onOpen: () => {} },
      DEFAULT_TOAST_AUTO_DISMISS_MS,
      null,
    ),
    null,
  );

  // Explicit opt-in autoDismissActionableMs is honored (clamped >= 250ms, <= 0 disables).
  assert.equal(
    shouldAutoDismissToast(
      { hasAction: true },
      DEFAULT_TOAST_AUTO_DISMISS_MS,
      15_000,
    ),
    15_000,
  );
  assert.equal(
    shouldAutoDismissToast(
      { hasAction: true },
      DEFAULT_TOAST_AUTO_DISMISS_MS,
      0,
    ),
    null,
  );

  // Non-actionable info toast auto-dismisses after positive duration (6000ms default).
  assert.equal(shouldAutoDismissToast({}, DEFAULT_TOAST_AUTO_DISMISS_MS), 6000);
  assert.equal(
    shouldAutoDismissToast({ hasAction: false }, DEFAULT_TOAST_AUTO_DISMISS_MS),
    6000,
  );
  assert.equal(shouldAutoDismissToast({}, 100), 250);
  assert.equal(shouldAutoDismissToast({}, 0), null);
});

test("hard invariants & CSS hygiene: zero audio files, zero OS notifications, zero window keydown, zero dead dark-mode selectors, zero console leaks", () => {
  // apps/desktop/public/sounds must not exist.
  assert.equal(
    existsSync(path.join(REPO_ROOT, "apps", "desktop", "public", "sounds")),
    false,
    "apps/desktop/public/sounds must not exist (offline Web Audio synthesis only)",
  );

  // Zero .wav / .mp3 / .ogg files tracked by git. Only tracked files count: walking the
  // tree would also scan untracked folders such as other worktrees under .claude/.
  const trackedFiles = execFileSync("git", ["ls-files", "-z"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter((file) => file.length > 0);
  assert.ok(
    trackedFiles.includes("tests/ui-notifications.mjs"),
    "git ls-files must list the repository's tracked files",
  );
  const audioAssets = trackedFiles.filter((file) =>
    /\.(wav|mp3|ogg)$/iu.test(file),
  );
  assert.deepEqual(
    audioAssets,
    [],
    `unexpected audio asset files found: ${audioAssets.join(", ")}`,
  );

  // Audit every file in apps/desktop/src/notifications/.
  const notificationFiles = collectFilesRecursively(NOTIFICATIONS_DIR);
  assert.ok(
    notificationFiles.length >= 4,
    "expected sound-and-alerts.ts, toast-stack.tsx, use-message-notifications.ts, style.css",
  );

  const forbiddenPatterns = [
    { label: ".wav reference", regex: /\.wav\b/iu },
    { label: "HTMLAudioElement", regex: /\bHTMLAudioElement\b/u },
    { label: "new Audio", regex: /\bnew\s+Audio\b/u },
    { label: "OS Notification API", regex: /\bNotification\b/u },
    { label: "requestPermission", regex: /\brequestPermission\b/u },
    { label: "sendNotification", regex: /\bsendNotification\b/u },
    { label: "plugin-notification", regex: /plugin-notification/u },
    { label: "isPermissionGranted", regex: /\bisPermissionGranted\b/u },
    { label: "EventSource / SSE", regex: /\bEventSource\b/u },
    {
      label: "console logging",
      regex: /\bconsole\.(log|info|debug|warn|error)\b/u,
    },
    {
      label: "unmerged ui-components import",
      regex: /@cv\/ui\/components\/ui\//u,
    },
  ];

  for (const filePath of notificationFiles) {
    const content = readFileSync(filePath, "utf8");
    const rel = path.relative(REPO_ROOT, filePath);
    for (const { label, regex } of forbiddenPatterns) {
      assert.equal(
        regex.test(content),
        false,
        `forbidden ${label} found in ${rel}`,
      );
    }
  }

  // Finding #2 invariant: zero global window.addEventListener("keydown" in toast-stack.tsx.
  const toastSource = readFileSync(
    path.join(NOTIFICATIONS_DIR, "toast-stack.tsx"),
    "utf8",
  );
  assert.equal(
    /window\.addEventListener\(\s*["']keydown["']/u.test(toastSource),
    false,
    'toast-stack.tsx must not attach global window.addEventListener("keydown", ...)',
  );

  // Finding #9 invariant: zero dead dark-mode selectors/media queries in style.css.
  const cssSource = readFileSync(
    path.join(NOTIFICATIONS_DIR, "style.css"),
    "utf8",
  );
  assert.equal(
    /@media\s*\([^)]*prefers-color-scheme:\s*dark/iu.test(cssSource),
    false,
    "style.css must not contain dead @media (prefers-color-scheme: dark) blocks",
  );
  assert.equal(
    /data-theme\s*=\s*["']dark["']/iu.test(cssSource),
    false,
    'style.css must not contain dead data-theme="dark" selectors',
  );
  assert.equal(
    /(^|[\s,>])\.dark(?=[\s.{:[])/mu.test(cssSource),
    false,
    "style.css must not contain dead .dark selectors",
  );
});

test("a hovered card stays paused when focus leaves it, and a focused one when the pointer leaves", () => {
  // Hover, focus the close button, then Tab out without moving the pointer.
  assert.equal(
    shouldResumeToastTimer({ hovered: true, focusInside: false }),
    false,
  );
  // Focus inside, pointer leaves.
  assert.equal(
    shouldResumeToastTimer({ hovered: false, focusInside: true }),
    false,
  );
  assert.equal(
    shouldResumeToastTimer({ hovered: true, focusInside: true }),
    false,
  );
  assert.equal(
    shouldResumeToastTimer({ hovered: false, focusInside: false }),
    true,
  );
  // Both handlers go through the one rule; blur reads the pointer state.
  const source = readFileSync(
    new URL(
      "../apps/desktop/src/notifications/toast-stack.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const blur = source.slice(
    source.indexOf("onBlur={"),
    source.indexOf("onBlur={") + 600,
  );
  assert.match(blur, /matches\(":hover"\)/u);
  assert.match(blur, /shouldResumeToastTimer\(/u);
  const leave = source.slice(
    source.indexOf("onMouseLeave={"),
    source.indexOf("onFocus={"),
  );
  assert.match(leave, /shouldResumeToastTimer\(/u);
});
