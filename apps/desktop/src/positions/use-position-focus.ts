import { useEffect, type RefObject } from "react";
import type { Position, Quality } from "@cv/api-client/position";

/** Moves focus to the opened position heading, approved rubric heading, or server checks heading. */
export function usePositionFocus({
  selected,
  position,
  loading,
  rubricEditor,
  report,
  checksFocusSerial,
  workspaceRootRef,
  focusSelectedHeadingRef,
  currentRubricHeadingRef,
  focusCurrentRubricRef,
  rubricChecksHeadingRef,
  focusRubricChecksRef,
}: {
  selected: string | null;
  position: Position | null;
  loading: boolean;
  rubricEditor: boolean;
  report: Quality | null;
  checksFocusSerial: number;
  workspaceRootRef: RefObject<HTMLDivElement | null>;
  focusSelectedHeadingRef: RefObject<boolean>;
  currentRubricHeadingRef: RefObject<HTMLHeadingElement | null>;
  focusCurrentRubricRef: RefObject<boolean>;
  rubricChecksHeadingRef: RefObject<HTMLHeadingElement | null>;
  focusRubricChecksRef: RefObject<boolean>;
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

  useEffect(() => {
    if (
      rubricEditor ||
      !focusCurrentRubricRef.current ||
      !currentRubricHeadingRef.current
    ) {
      return;
    }
    focusCurrentRubricRef.current = false;
    currentRubricHeadingRef.current.focus();
  }, [rubricEditor, position]);

  useEffect(() => {
    if (
      !focusRubricChecksRef.current ||
      !rubricEditor ||
      !report ||
      !rubricChecksHeadingRef.current
    ) {
      return;
    }
    focusRubricChecksRef.current = false;
    rubricChecksHeadingRef.current.focus();
  }, [checksFocusSerial, rubricEditor, report]);
}
