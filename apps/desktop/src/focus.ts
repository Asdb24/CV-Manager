// Where keyboard focus goes when the control that had it leaves the page. Pure, so Node runs
// it in tests.

/**
 * The row that takes focus when the row `id` leaves a list: the one after it, else the one
 * before it; null when it was the only row or is not in `ids`.
 */
export function neighbourAfterRemoval<T>(ids: readonly T[], id: T): T | null {
  const at = ids.indexOf(id);
  if (at < 0) return null;
  return ids[at + 1] ?? ids[at - 1] ?? null;
}

/** The control that has focus now, to give focus back to after what it opens is closed. */
export function focusedControl(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement ? active : null;
}

/** Whether focus was lost: the focused control left the page and focus fell to the body. */
export function focusLost(
  active: Element | null,
  body: Element | null,
): boolean {
  return active === null || active === body || !active.isConnected;
}

/** Focuses the current screen heading (`main h1`, or standalone `h1`). */
export function focusScreenHeading(): void {
  if (typeof document === "undefined") return;
  (
    document.querySelector<HTMLElement>("main h1") ??
    document.querySelector<HTMLElement>("h1")
  )?.focus();
}

/**
 * Restores keyboard focus when a dialog closes: back to its opener while it is
 * connected and enabled, otherwise to the screen heading when focus would be lost.
 */
export function restoreDialogFocus(
  event: { preventDefault: () => void },
  opener: Element | null,
  dialog: Element | null = null,
): void {
  event.preventDefault();
  if (typeof document === "undefined") return;
  if (
    opener instanceof HTMLElement &&
    opener.isConnected &&
    opener !== document.body &&
    !opener.matches(":disabled")
  ) {
    opener.focus();
    if (document.activeElement === opener) return;
  }
  if (
    focusLost(document.activeElement, document.body) ||
    document.activeElement === opener ||
    dialog?.contains(document.activeElement)
  ) {
    focusScreenHeading();
  }
}
