import { useEffect, useRef } from "react";
import { Button } from "@cv/ui/components/ui/button";
import { GROUP_PAGE_SIZE } from "./matching";

/**
 * Remember one element selector before clicking "Hiện thêm" and move keyboard focus
 * to it after `shown` changes, so unmounting the last-page button never drops focus
 * to the document body.
 */
export function useMoreFocus(
  containerRef: Readonly<{ current: HTMLElement | null }>,
  shown: number | string,
): (selector: string | null) => void {
  const pending = useRef<string | null>(null);

  useEffect(() => {
    const selector = pending.current;
    if (!selector) return;
    pending.current = null;
    containerRef.current?.querySelector<HTMLElement>(selector)?.focus();
  }, [containerRef, shown]);

  return (selector: string | null) => {
    pending.current = selector;
  };
}

/** Renders "Hiện thêm {step} {unit}" while more rows remain in a paginated list or group. */
export function ShowMoreRows({
  remaining,
  unit = "hồ sơ",
  onMore,
}: {
  remaining: number;
  unit?: string;
  onMore: () => void;
}) {
  if (remaining <= 0) return null;
  const step = Math.min(remaining, GROUP_PAGE_SIZE);
  return (
    <div>
      <Button type="button" variant="outline" size="sm" onClick={onMore}>
        Hiện thêm {String(step)} {unit}
      </Button>
    </div>
  );
}
