"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { OPEN_MODAL } from "../open-modal";
import { SidebarNavContent, type SidebarNavContentProps } from "./sidebar";

/** Long enough that a pointer only passing over the rail opens nothing. */
const OPEN_DELAY_MS = 150;
const CLOSE_DELAY_MS = 250;

/**
 * The menu beside the page: a rail of icons that opens over the page while the pointer or the
 * keyboard is on it. Pinned, it stays open and takes its full width.
 */
export function DesktopSidebar({
  pinned,
  mainId,
  ...content
}: Omit<SidebarNavContentProps, "isCompact" | "closeDrawer" | "pinned"> & {
  pinned: boolean;
  mainId: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const sidebar = useRef<HTMLElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const open = pinned || expanded;
  const overlay = open && !pinned;

  function expand(next: boolean, delay: number) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setExpanded(next);
    }, delay);
  }

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );

  // Esc closes the menu wherever the focus is; a focus inside it goes back to the page.
  useEffect(() => {
    if (!overlay) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector(OPEN_MODAL)) return;
      // Cancel any pending hover-open timer so Escape keeps the menu closed.
      window.clearTimeout(timer.current);
      setExpanded(false);
      if (sidebar.current?.contains(document.activeElement))
        document.getElementById(mainId)?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [overlay, mainId]);

  return (
    <div
      data-slot="sidebar-rail"
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 self-start lg:block",
        pinned ? "z-20 w-60" : "z-40 w-20",
      )}
    >
      <aside
        ref={sidebar}
        data-cv-screen=""
        data-slot="desktop-sidebar"
        data-sidebar-state={pinned ? "pinned" : overlay ? "overlay" : "compact"}
        aria-label="Thanh điều hướng bên trái"
        onPointerEnter={(event) => {
          if (event.pointerType !== "touch") expand(true, OPEN_DELAY_MS);
        }}
        onPointerLeave={(event) => {
          // A clicked item keeps the focus but not its ring; only the keyboard holds the menu.
          const keep = event.currentTarget.querySelector(":focus-visible");
          expand(keep !== null, CLOSE_DELAY_MS);
        }}
        onFocus={(event) => {
          if (event.target.matches(":focus-visible")) expand(true, 0);
        }}
        onBlur={(event) => {
          const { currentTarget, relatedTarget } = event;
          if (
            !currentTarget.contains(relatedTarget) &&
            !currentTarget.matches(":hover")
          )
            expand(false, 0);
        }}
        className={cn(
          "absolute inset-y-0 left-0 overflow-clip border-r border-sidebar-border bg-sidebar transition-[width,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          open ? "w-60" : "w-20",
          overlay && "shadow-[var(--shadow-panel)]",
        )}
      >
        {/* At its final width at once: only the edge slides, the items never shift. */}
        <div className={cn("h-full", open ? "w-60" : "w-20")}>
          <SidebarNavContent {...content} pinned={pinned} isCompact={!open} />
        </div>
      </aside>
    </div>
  );
}
