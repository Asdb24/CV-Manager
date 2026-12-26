import { useEffect, useRef, type RefObject } from "react";
import { focusLost, focusScreenHeading } from "../focus";
import type { CompanyListStatus } from "./use-workspace";

function findCompanyLink(
  container: HTMLElement | null,
  companyId: string,
): HTMLAnchorElement | null {
  if (!container) return null;
  const links =
    container.querySelectorAll<HTMLAnchorElement>("a[data-company-id]");
  for (const link of links) {
    if (link.getAttribute("data-company-id") === companyId) return link;
  }
  return null;
}

/**
 * Restores keyboard focus to the company link after leaving detail once the
 * list read settles, falling back to the heading without stealing user focus.
 */
export function useCompanyReturnFocus({
  enabled,
  selectedId,
  canRead,
  listStatus,
  listRef,
  headerRef,
}: {
  enabled: boolean;
  selectedId: string | null;
  canRead: boolean;
  listStatus: CompanyListStatus;
  listRef: RefObject<HTMLDivElement | null>;
  headerRef: RefObject<HTMLHeadingElement | null>;
}): void {
  const previousSelectedRef = useRef<string | null>(selectedId);
  const returnFocusIdRef = useRef<string | null>(null);

  useEffect(() => {
    const previous = previousSelectedRef.current;
    previousSelectedRef.current = selectedId;

    if (!enabled || selectedId !== null) {
      returnFocusIdRef.current = null;
      return;
    }

    if (previous !== null) {
      returnFocusIdRef.current = previous;
    }

    const targetId = returnFocusIdRef.current;
    if (targetId === null) return;

    const settled =
      !canRead || listStatus === "ready" || listStatus === "failed";
    if (!settled) return;

    returnFocusIdRef.current = null;

    const active = document.activeElement;
    if (active !== headerRef.current && !focusLost(active, document.body)) {
      return;
    }

    if (canRead && listStatus === "ready") {
      const link = findCompanyLink(listRef.current, targetId);
      if (link?.isConnected) {
        link.focus();
        return;
      }
    }

    if (headerRef.current) headerRef.current.focus();
    else focusScreenHeading();
  }, [enabled, selectedId, canRead, listStatus, listRef, headerRef]);
}
