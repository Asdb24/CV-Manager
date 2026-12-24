import { useEffect, type RefObject } from "react";
import type { Position } from "@cv/api-client/position";

/** Moves focus to the opened position's heading once it is on screen. */
export function usePositionFocus({
  selected,
  position,
  loading,
  workspaceRootRef,
  focusSelectedHeadingRef,
}: {
  selected: string | null;
  position: Position | null;
  loading: boolean;
  workspaceRootRef: RefObject<HTMLDivElement | null>;
  focusSelectedHeadingRef: RefObject<boolean>;
}) {
  useEffect(() => {
    if (!focusSelectedHeadingRef.current || selected === null) return;
    const frame = requestAnimationFrame(() => {
      const root = workspaceRootRef.current;
      if (!root) return;
      const heading = root.querySelector<HTMLElement>(
        "[data-position-detail-heading]",
      );
      if (heading) {
        heading.tabIndex = -1;
        heading.focus();
        if (!loading && position?.id === selected) {
          focusSelectedHeadingRef.current = false;
        }
      }
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [selected, position, loading]);
}
