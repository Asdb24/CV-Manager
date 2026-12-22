import { nextBackoffDelayMs } from "./unread-poller";

export interface ShellAccessRetryState {
  authorityKey: string | null;
  blocked: boolean;
  accessState: "loading" | "ready" | "error";
  hasValue: boolean;
}

export interface ShellAccessRetryController {
  sync(state: ShellAccessRetryState): void;
  dispose(): void;
}

export function createShellAccessRetryController(deps: {
  retry: (signal: AbortSignal) => unknown;
  nextDelayMs?: (attempt: number) => number;
  setTimer?: (cb: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}): ShellAccessRetryController {
  let attempt = 0;
  let timer: unknown = null;
  let inFlightCtrl: AbortController | null = null;
  let disposed = false;
  let generation = 0;
  let lastState: ShellAccessRetryState = {
    authorityKey: null,
    blocked: false,
    accessState: "loading",
    hasValue: false,
  };

  const delayFn = deps.nextDelayMs ?? nextBackoffDelayMs;
  const scheduleFn =
    deps.setTimer ?? ((cb, ms) => globalThis.setTimeout(cb, ms));
  const clearFn =
    deps.clearTimer ??
    ((handle) => {
      globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
    });

  const canRetryState = (state: ShellAccessRetryState): boolean =>
    Boolean(state.authorityKey) &&
    !state.blocked &&
    state.accessState === "error" &&
    !state.hasValue;

  const cancelPending = (): void => {
    generation += 1;
    if (timer !== null) {
      clearFn(timer);
      timer = null;
    }
    inFlightCtrl?.abort();
    inFlightCtrl = null;
  };

  const fireRetry = (expectedGen: number): void => {
    const ctrl = new AbortController();
    inFlightCtrl = ctrl;
    const settle = (): void => {
      if (inFlightCtrl === ctrl) {
        inFlightCtrl = null;
      }
      if (
        !disposed &&
        expectedGen === generation &&
        !ctrl.signal.aborted &&
        canRetryState(lastState)
      ) {
        scheduleNext();
      }
    };
    Promise.resolve(deps.retry(ctrl.signal)).then(settle, settle);
  };

  const scheduleNext = (): void => {
    if (
      disposed ||
      timer !== null ||
      inFlightCtrl !== null ||
      !canRetryState(lastState)
    ) {
      return;
    }
    const expectedGen = generation;
    const delay = delayFn(attempt + 1);
    timer = scheduleFn(() => {
      timer = null;
      if (disposed || expectedGen !== generation || !canRetryState(lastState)) {
        return;
      }
      attempt += 1;
      fireRetry(expectedGen);
    }, delay);
  };

  return {
    sync(nextState: ShellAccessRetryState): void {
      if (disposed) return;
      const prevState = lastState;
      lastState = nextState;

      const authorityChanged =
        prevState.authorityKey !== nextState.authorityKey;
      if (authorityChanged) {
        cancelPending();
        attempt = 0;
      }

      if (!canRetryState(nextState)) {
        cancelPending();
        if (nextState.accessState !== "error" || nextState.hasValue) {
          attempt = 0;
        }
        return;
      }

      const wasBlockedSameAuthority =
        !authorityChanged &&
        prevState.blocked &&
        !nextState.blocked &&
        prevState.accessState === "error" &&
        !prevState.hasValue;

      if (wasBlockedSameAuthority) {
        cancelPending();
        attempt = 0;
        fireRetry(generation);
        return;
      }

      scheduleNext();
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      cancelPending();
    },
  };
}
