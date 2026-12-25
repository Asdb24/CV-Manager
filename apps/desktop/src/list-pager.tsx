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
  onFirst,
  onPrevious,
  onNext,
}: {
  status: string;
  hasPrevious: boolean;
  hasNext: boolean;
  loading: boolean;
  onFirst?: () => void;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const paged = hasPrevious || hasNext;
  const button = (label: string, available: boolean, onPress: () => void) => (
    <Button
      variant="outline"
      disabled={!available}
      aria-disabled={(available && loading) || undefined}
      onClick={() => {
        if (!loading) onPress();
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
          {onFirst && button("Về trang đầu", hasPrevious, onFirst)}
          {button("Trang trước", hasPrevious, onPrevious)}
          {button("Trang tiếp", hasNext, onNext)}
        </>
      )}
    </div>
  );
}
