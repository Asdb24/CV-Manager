import { useEffect, useState } from "react";
import { shellAvailable, shellCaller } from "./settings/shell-bridge";

export const FULLSCREEN_EXIT_HINT = "Bấm F11 để thoát toàn màn hình.";
const HINT_MS = 3500;

const callShell = shellCaller({
  unavailable: "FULLSCREEN_UNAVAILABLE",
  failed: "FULLSCREEN_FAILED",
});

/** F11 switches the application window to full screen and back, on every screen. */
export function FullscreenShortcut() {
  const [hint, setHint] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "F11" || !shellAvailable()) return;
      event.preventDefault();
      if (event.repeat) return;
      // A refused switch leaves the window as it is; there is nothing to tell.
      callShell<boolean>("toggle_fullscreen").then(setHint, () => undefined);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!hint) return;
    const timer = window.setTimeout(() => {
      setHint(false);
    }, HINT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [hint]);

  // Explicit aria-live keeps Radix hideOthers from hiding the hint over modals.
  return (
    <div
      data-cv-screen=""
      data-slot="fullscreen-hint"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={
        hint
          ? "pointer-events-none fixed top-3 left-1/2 z-[60] -translate-x-1/2 rounded-[var(--radius)] border border-border bg-popover px-3.5 py-2 text-sm font-medium text-popover-foreground shadow-[var(--shadow-panel)]"
          : "sr-only"
      }
    >
      {hint ? FULLSCREEN_EXIT_HINT : ""}
    </div>
  );
}
