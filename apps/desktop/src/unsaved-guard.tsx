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
            document.querySelector<HTMLElement>("main h1")?.focus();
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

function replaceAddress(hash: string): void {
  window.history.replaceState(null, "", addressUrl(hash));
}

function pushAddress(hash: string): void {
  window.history.pushState(null, "", addressUrl(hash));
}

/**
 * The route in the address bar, changed only after the guard agrees. A link or a typed
 * address moves the bar first, so a refused change puts the open screen's address back.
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
  const [route, setRoute] = useState(() => parse(shown.current));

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
      replaceAddress(hash);
      show(hash);
    },
    [show],
  );
  const open = useCallback(
    (next: string, then?: () => void) => {
      const hash = asHash(next);
      const move = () => {
        if (window.location.hash !== hash) window.location.hash = hash;
        show(hash);
        then?.();
      };
      if (hash === shown.current) move();
      else guard.confirmLeave(move);
    },
    [guard, show],
  );

  useEffect(() => {
    const onHashChange = () => {
      const { hash } = window.location;
      if (hash === shown.current) return;
      if (guard.isDirty()) pushAddress(shown.current);
      open(hash);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [guard, open]);

  return { route, open, replace };
}
