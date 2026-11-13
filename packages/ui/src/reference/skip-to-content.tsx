import type { MouseEvent } from "react";

/** Move focus within the current page without changing its hash route. */
export function skipToContent(event: MouseEvent<HTMLAnchorElement>) {
  const targetId = event.currentTarget.hash.slice(1);
  const target = event.currentTarget.ownerDocument.getElementById(targetId);
  if (!target) return;
  event.preventDefault();
  target.focus();
  target.scrollIntoView({ block: "start" });
}
