import type { ReactNode } from "react";

/** The end of a long dialog that scrolls: its buttons stay in view at any height. */
export function StickyDialogFooter({ children }: { children: ReactNode }) {
  return (
    <div className="sticky -bottom-6 z-10 -mx-6 -mb-6 grid gap-3 border-t border-border bg-popover px-6 py-4">
      {children}
    </div>
  );
}
