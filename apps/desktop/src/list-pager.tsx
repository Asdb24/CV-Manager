import { useState } from "react";
import { cn } from "@cv/ui";
import { Button } from "@cv/ui/components/ui/button";

/**
 * What a list page holds, read out when it changes, and the paging buttons when there is
 * another page. A pressed button keeps the focus while its page loads.
 */
export function ListPager({
  status,
  hasPrevious,
  hasNext,
  loading,
  disabled = false,
  onFirst,
  onPrevious,
  onNext,
}: {
  status: string;
  hasPrevious: boolean;
  hasNext: boolean;
  loading: boolean;
  disabled?: boolean | undefined;
  onFirst?: () => void;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const [settled, setSettled] = useState(() =>
    loading ? { hasPrevious: false, hasNext: false } : { hasPrevious, hasNext },
  );
  if (
    !loading &&
    (settled.hasPrevious !== hasPrevious || settled.hasNext !== hasNext)
  ) {
    setSettled({ hasPrevious, hasNext });
  }
  const effectivePrevious = loading ? settled.hasPrevious : hasPrevious;
  const effectiveNext = loading ? settled.hasNext : hasNext;
  const paged = effectivePrevious || effectiveNext;
  const button = (label: string, available: boolean, onPress: () => void) => (
    <Button
      variant="outline"
      disabled={disabled || !available}
      aria-disabled={(!disabled && available && loading) || undefined}
      onClick={() => {
        if (!disabled && !loading) onPress();
      }}
    >
      {label}
    </Button>
  );
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-end gap-2.5 pt-1",
        status === "" && !paged && "sr-only",
      )}
    >
      <p
        role="status"
        className="m-0 mr-auto text-sm text-muted-foreground tabular-nums"
      >
        {status}
      </p>
      {paged && (
        <>
          {onFirst && button("Về trang đầu", effectivePrevious, onFirst)}
          {button("Trang trước", effectivePrevious, onPrevious)}
          {button("Trang tiếp", effectiveNext, onNext)}
        </>
      )}
    </div>
  );
}
