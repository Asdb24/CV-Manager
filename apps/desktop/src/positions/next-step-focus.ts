/** Where focus goes once an opened position is on screen. */
export type OpenedPositionFocus = "heading" | "next-step";

/**
 * Brings the control of a tab's next step to the middle of the screen, with the button that
 * follows it, and focuses it. False when the tab holds no such control yet.
 */
export function focusNextStep(panel: HTMLElement): boolean {
  const shown = [
    ...panel.querySelectorAll<HTMLElement>("[data-next-step-target]"),
  ].filter((node) => !node.closest("[hidden]"));
  const target = shown.find((node) => !node.matches(":disabled")) ?? shown[0];
  if (!target) return false;
  target.scrollIntoView({ block: "center" });
  target.focus({ preventScroll: true });
  return true;
}
