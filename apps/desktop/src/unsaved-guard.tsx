import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@cv/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@cv/ui/components/ui/dialog";
import { focusLost, focusScreenHeading } from "./focus";

type UnsavedDraftGuard = {
  report: (id: string, dirty: boolean) => void;
  isDirty: () => boolean;
  /** Runs `action` now, or once the person agrees to lose the draft. */
  confirmLeave: (action: () => void) => void;
};

const UnsavedDraftContext = createContext<UnsavedDraftGuard>({
  report: () => undefined,
  isDirty: () => false,
  confirmLeave: (action) => {
    action();
  },
});

export function useUnsavedDraft(): UnsavedDraftGuard {
  return useContext(UnsavedDraftContext);
}

/** Says whether this screen holds a draft that leaving would lose. */
export function useRegisterUnsavedDraft(dirty: boolean): void {
  const { report } = useUnsavedDraft();
  const id = useId();
  useEffect(() => {
    report(id, dirty);
    return () => {
      report(id, false);
    };
  }, [report, id, dirty]);
}

/** The one place that asks before an unsaved scoring draft is lost by moving on. */
export function UnsavedDraftProvider({ children }: { children: ReactNode }) {
  const dirty = useRef(new Set<string>());
  const [leave, setLeave] = useState<(() => void) | null>(null);
  // Where focus goes back when the person stays; null once they leave.
  const returnTo = useRef<Element | null>(null);

  const guard = useMemo<UnsavedDraftGuard>(() => {
    const isDirty = () => dirty.current.size > 0;
    return {
      report: (id, value) => {
        if (value) dirty.current.add(id);
        else dirty.current.delete(id);
        // Saved, or the session ended and the screen is gone: nothing is left to ask.
        if (!isDirty()) setLeave(null);
      },
      isDirty,
      confirmLeave: (action) => {
        if (!isDirty()) {
          action();
          return;
        }
        returnTo.current = document.activeElement;
        setLeave(() => action);
      },
    };
  }, []);

  return (
    <UnsavedDraftContext.Provider value={guard}>
      {children}
      <Dialog
        open={leave !== null}
        onOpenChange={(open) => {
          if (!open) setLeave(null);
        }}
      >
        <DialogContent
          data-cv-screen=""
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = returnTo.current;
            returnTo.current = null;
            if (
              target instanceof HTMLElement &&
              target.isConnected &&
              target !== document.body &&
              target.closest('[data-state="closed"]') === null
            ) {
              target.focus();
              return;
            }
            focusScreenHeading();
          }}
        >
          <DialogHeader>
            <DialogTitle>Bản nháp đánh giá chưa lưu</DialogTitle>
            <DialogDescription>
              Bạn đang có thay đổi chấm điểm chưa lưu. Nếu rời màn hình ngay lúc
              này, các mức chưa lưu sẽ bị bỏ.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setLeave(null);
              }}
            >
              Ở lại tiếp tục chấm
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                returnTo.current = null;
                setLeave(null);
                leave?.();
              }}
            >
              Rời màn hình
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </UnsavedDraftContext.Provider>
  );
}

/** "" for the first screen, otherwise "#route", as `window.location.hash` spells them. */
function asHash(route: string): string {
  const name = route.replace(/^#/u, "");
  return name ? `#${name}` : "";
}

function addressUrl(hash: string): string {
  const { pathname, search } = window.location;
  return hash || pathname + search;
}

const ROUTE_INDEX_KEY = "__cvRouteIndex";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readHistoryPos(state: unknown): number | null {
  if (!isRecord(state)) return null;
  const pos = state[ROUTE_INDEX_KEY];
  return typeof pos === "number" && Number.isInteger(pos) && pos >= 0
    ? pos
    : null;
}

function withHistoryPos(state: unknown, pos: number): Record<string, unknown> {
  return isRecord(state)
    ? { ...state, [ROUTE_INDEX_KEY]: pos }
    : { [ROUTE_INDEX_KEY]: pos };
}

function replaceAddress(hash: string, pos: number): void {
  window.history.replaceState(
    withHistoryPos(window.history.state, pos),
    "",
    addressUrl(hash),
  );
}

function pushAddress(hash: string, pos: number): void {
  window.history.pushState({ [ROUTE_INDEX_KEY]: pos }, "", addressUrl(hash));
}

/**
 * The route in the address bar, changed only after the guard agrees. Browser back/forward
 * or a typed address moves the bar first, so a refused change steps back without truncating
 * history; hash links are guarded before navigation when a draft is dirty.
 * `parse` must be a function that does not change between renders.
 */
export function useGuardedRoute<T>(parse: (hash: string) => T): {
  route: T;
  /** Opens a route; `then` runs with it, so not when the person stays. */
  open: (route: string, then?: () => void) => void;
  /** Shows another address without asking and without a step in the history. */
  replace: (route: string) => void;
} {
  const guard = useUnsavedDraft();
  const shown = useRef(window.location.hash);
  const posRef = useRef(readHistoryPos(window.history.state) ?? 0);
  const [route, setRoute] = useState(() => parse(shown.current));
  const previousRoute = useRef(route);

  useEffect(() => {
    if (readHistoryPos(window.history.state) === null) {
      replaceAddress(shown.current, posRef.current);
    }
  }, []);

  useEffect(() => {
    if (Object.is(previousRoute.current, route)) return;
    previousRoute.current = route;
    if (typeof requestAnimationFrame !== "function") return;
    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      if (!cancelled && focusLost(document.activeElement, document.body))
        focusScreenHeading();
    });
    return () => {
      cancelled = true;
      if (typeof cancelAnimationFrame === "function")
        cancelAnimationFrame(frame);
    };
  }, [route]);

  const show = useCallback(
    (hash: string) => {
      shown.current = hash;
      setRoute(parse(hash));
    },
    [parse],
  );
  const replace = useCallback(
    (next: string) => {
      const hash = asHash(next);
      const pos = readHistoryPos(window.history.state) ?? posRef.current;
      posRef.current = pos;
      replaceAddress(hash, pos);
      show(hash);
    },
    [show],
  );
  const open = useCallback(
    (next: string, then?: () => void) => {
      const hash = asHash(next);
      const move = () => {
        const basePos = readHistoryPos(window.history.state) ?? posRef.current;
        if (window.location.hash !== hash) {
          const nextPos = basePos + 1;
          pushAddress(hash, nextPos);
          posRef.current = nextPos;
        } else {
          posRef.current = basePos;
        }
        show(hash);
        then?.();
      };
      if (hash === shown.current) move();
      else guard.confirmLeave(move);
    },
    [guard, show],
  );

  useEffect(() => {
    const syncSameHashPos = () => {
      if (window.location.hash !== shown.current) return;
      const statePos = readHistoryPos(window.history.state);
      if (statePos !== null) posRef.current = statePos;
    };
    const onHashChange = () => {
      const { hash } = window.location;
      if (hash === shown.current) {
        syncSameHashPos();
        return;
      }
      const statePos = readHistoryPos(window.history.state);
      const nextPos = statePos ?? posRef.current + 1;
      if (statePos === null) {
        replaceAddress(hash, nextPos);
      }
      if (!guard.isDirty()) {
        posRef.current = nextPos;
        show(hash);
        return;
      }
      const delta = nextPos - posRef.current;
      if (delta !== 0) window.history.go(-delta);
      else replaceAddress(shown.current, posRef.current);
      guard.confirmLeave(() => {
        const currentPos =
          readHistoryPos(window.history.state) ?? posRef.current;
        const step = nextPos - currentPos;
        posRef.current = nextPos;
        show(hash);
        if (step !== 0) window.history.go(step);
        else if (window.location.hash !== hash) {
          replaceAddress(hash, nextPos);
        }
      });
    };
    const onClick = (event: MouseEvent) => {
      const plainClick =
        event.button === 0 &&
        !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
      if (!guard.isDirty() || event.defaultPrevented || !plainClick) return;
      const link =
        event.target instanceof Element
          ? event.target.closest('a[href^="#"]')
          : null;
      const next = link?.getAttribute("href");
      if (!next || next === shown.current) return;
      event.preventDefault();
      open(next);
    };
    window.addEventListener("popstate", syncSameHashPos);
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("popstate", syncSameHashPos);
      window.removeEventListener("hashchange", onHashChange);
      window.removeEventListener("click", onClick);
    };
  }, [guard, open, show]);

  return { route, open, replace };
}
