import { useEffect, type RefObject } from "react";
import type { Position, Quality } from "@cv/api-client/position";
import { focusNextStep, type OpenedPositionFocus } from "./next-step-focus";

/**
 * Moves focus to the opened position (its heading, or the next step of one just created),
 * the approved rubric heading, or the server checks heading.
 */
export function usePositionFocus({
  selected,
  position,
  loading,
  rubricEditor,
  report,
  checksFocusSerial,
  workspaceRootRef,
  focusOpenedRef,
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
  focusOpenedRef: RefObject<OpenedPositionFocus | null>;
  currentRubricHeadingRef: RefObject<HTMLHeadingElement | null>;
  focusCurrentRubricRef: RefObject<boolean>;
  rubricChecksHeadingRef: RefObject<HTMLHeadingElement | null>;
  focusRubricChecksRef: RefObject<boolean>;
}) {
  useEffect(() => {
    if (focusOpenedRef.current === null || selected === null) return;
    const frame = requestAnimationFrame(() => {
      const root = workspaceRootRef.current;
      if (!root) return;
      const heading = root.querySelector<HTMLElement>(
        "[data-position-detail-heading]",
      );
      if (!heading) return;
      const ready = !loading && position?.id === selected;
      const panel =
        ready && focusOpenedRef.current === "next-step"
          ? root.querySelector<HTMLElement>(
              '[role="tabpanel"][data-state="active"]',
            )
          : null;
      if (!panel || !focusNextStep(panel)) {
        heading.tabIndex = -1;
        heading.focus();
      }
      if (ready) focusOpenedRef.current = null;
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
