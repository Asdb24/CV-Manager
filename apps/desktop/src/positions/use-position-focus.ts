import { useEffect, type RefObject } from "react";
import type { Position } from "@cv/api-client/position";

/** Moves focus to the opened position's heading, or to the new-position form, once it is on screen. */
export function usePositionFocus({
  appearance,
  selected,
  position,
  loading,
  manualCreateOpen,
  workspaceRootRef,
  authoringPositionHeadingRef,
  creationFormRef,
  focusSelectedHeadingRef,
  focusCreationRef,
}: {
  appearance: "authoring" | "reference";
  selected: string | null;
  position: Position | null;
  loading: boolean;
  manualCreateOpen: boolean;
  workspaceRootRef: RefObject<HTMLDivElement | null>;
  authoringPositionHeadingRef: RefObject<HTMLHeadingElement | null>;
  creationFormRef: RefObject<HTMLFormElement | null>;
  focusSelectedHeadingRef: RefObject<boolean>;
  focusCreationRef: RefObject<boolean>;
}) {
  useEffect(() => {
    if (!focusSelectedHeadingRef.current || selected === null) return;
    if (appearance === "reference") {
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
    }
    if (loading || position?.id !== selected) return;
    const frame = requestAnimationFrame(() => {
      if (authoringPositionHeadingRef.current) {
        authoringPositionHeadingRef.current.focus();
        focusSelectedHeadingRef.current = false;
      }
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [appearance, selected, position, loading]);

  useEffect(() => {
    if (
      selected ||
      loading ||
      !focusCreationRef.current ||
      (appearance === "reference" && !manualCreateOpen)
    ) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      const input = creationFormRef.current?.querySelector("input");
      if (input && !input.disabled) {
        input.focus();
        focusCreationRef.current = false;
      }
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [selected, loading, appearance, manualCreateOpen]);
}
